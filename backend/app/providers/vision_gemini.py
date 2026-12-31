import asyncio
import base64
import json
from pathlib import Path
import re
import time
from typing import Any

import httpx

from app.core.config import get_settings
from app.providers.base import VisionProvider

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
OPENROUTER_API_URL = "https://openrouter.ai/api/v1/chat/completions"
RETRYABLE_STATUS_CODES = {429, 500, 502, 503, 504}
VALID_FRAME_TYPES = {"math", "diagram", "code", "slide", "talking_head", "other"}

DEFAULT_VISION_PROMPT = """Analyze this video tutorial frame and respond with ONLY a valid JSON object (no extra commentary):
{
  "frame_type": "math | diagram | code | slide | talking_head | other",
  "content_text": "clean extracted text, LaTeX equations ($...$ / $$...$$), code block, or concise diagram description. Empty string if talking_head/other.",
  "confidence": 0.0
}

Rules:
- Use "talking_head" if the frame mainly shows a speaker face with no useful board/slide/code content.
- Use "math" for handwritten or typeset equations/derivations.
- Use "diagram" for charts, circuits, graphs, flowcharts, geometry, or architecture drawings.
- Use "code" for IDE/terminal/code snippets.
- Use "slide" for text/bullet lecture slides.
- Set confidence between 0.0 and 1.0 (use < 0.65 if blurry, handwritten and hard to read, or partially occluded by a hand/cursor).
"""

_FENCED_JSON_RE = re.compile(r"```(?:json)?\s*(.*?)\s*```", re.DOTALL | re.IGNORECASE)


def parse_vision_json(raw_text: str) -> dict[str, Any]:
    """Parse structured JSON response from VLM, stripping optional markdown fences."""
    text = (raw_text or "").strip()
    fence_match = _FENCED_JSON_RE.search(text)
    if fence_match:
        text = fence_match.group(1).strip()

    parsed: dict[str, Any]
    try:
        loaded = json.loads(text)
        parsed = loaded if isinstance(loaded, dict) else {}
    except json.JSONDecodeError:
        brace_start = text.find("{")
        brace_end = text.rfind("}")
        if brace_start != -1 and brace_end > brace_start:
            try:
                loaded = json.loads(text[brace_start : brace_end + 1])
                parsed = loaded if isinstance(loaded, dict) else {}
            except json.JSONDecodeError:
                parsed = {"frame_type": "other", "content_text": text[:1000], "confidence": 0.4}
        else:
            parsed = {"frame_type": "other", "content_text": text[:1000], "confidence": 0.4}

    frame_type = str(parsed.get("frame_type") or "other").strip().lower()
    if frame_type not in VALID_FRAME_TYPES:
        frame_type = "other"

    content_text = str(parsed.get("content_text") or "").strip()
    raw_conf = parsed.get("confidence", 0.5)
    try:
        confidence = float(raw_conf)
    except (TypeError, ValueError):
        confidence = 0.5
    confidence = max(0.0, min(1.0, round(confidence, 3)))

    return {
        "frame_type": frame_type,
        "content_text": content_text,
        "confidence": confidence,
        "low_confidence": confidence < 0.65,
    }


class GeminiVisionProvider(VisionProvider):
    def __init__(
        self,
        gemini_api_key: str | None = None,
        gemini_model: str | None = None,
        openrouter_api_key: str | None = None,
        openrouter_model: str | None = None,
        min_interval_sec: float = 0.5,
        max_retries: int = 3,
        backoff_base_sec: float = 1.0,
        timeout_sec: float = 60.0,
    ) -> None:
        settings = get_settings()
        self.gemini_api_key = (
            gemini_api_key if gemini_api_key is not None else settings.gemini_api_key
        ).strip()
        self.gemini_model = gemini_model or settings.gemini_vision_model
        self.openrouter_api_key = (
            openrouter_api_key if openrouter_api_key is not None else settings.openrouter_api_key
        ).strip()
        self.openrouter_model = openrouter_model or settings.openrouter_vision_model
        self.min_interval_sec = max(0.0, min_interval_sec)
        self.max_retries = max(1, max_retries)
        self.backoff_base_sec = max(0.0, backoff_base_sec)
        self.timeout_sec = timeout_sec
        self._last_call_ts = 0.0

    async def _pace(self) -> None:
        if self.min_interval_sec <= 0:
            return
        elapsed = time.monotonic() - self._last_call_ts
        wait_for = self.min_interval_sec - elapsed
        if wait_for > 0:
            await asyncio.sleep(wait_for)
        self._last_call_ts = time.monotonic()

    async def _call_gemini(self, b64_image: str, prompt: str) -> dict[str, Any]:
        url = f"{GEMINI_API_BASE}/{self.gemini_model}:generateContent"
        params = {"key": self.gemini_api_key}
        body = {
            "contents": [
                {
                    "parts": [
                        {"text": prompt},
                        {
                            "inline_data": {
                                "mime_type": "image/jpeg",
                                "data": b64_image,
                            }
                        },
                    ]
                }
            ],
            "generationConfig": {
                "temperature": 0.1,
                "responseMimeType": "application/json",
            },
        }

        last_error: Exception | None = None
        async with httpx.AsyncClient(timeout=self.timeout_sec) as client:
            for attempt in range(self.max_retries):
                await self._pace()
                try:
                    response = await client.post(url, params=params, json=body)
                    if response.status_code in RETRYABLE_STATUS_CODES:
                        last_error = RuntimeError(
                            f"Gemini Vision HTTP {response.status_code}: {response.text[:200]}"
                        )
                        if attempt < self.max_retries - 1:
                            await asyncio.sleep(self.backoff_base_sec * (2**attempt))
                            continue
                        raise last_error

                    response.raise_for_status()
                    payload = response.json()
                    candidates = payload.get("candidates") or []
                    if not candidates:
                        raise RuntimeError("Gemini Vision returned no candidates")
                    parts = candidates[0].get("content", {}).get("parts") or []
                    raw_text = "".join(str(p.get("text") or "") for p in parts)
                    parsed = parse_vision_json(raw_text)
                    parsed["extractor"] = "gemini_vlm"
                    return parsed
                except httpx.HTTPStatusError as exc:
                    raise RuntimeError(
                        f"Gemini Vision failed HTTP {exc.response.status_code}: {exc.response.text[:200]}"
                    ) from exc
                except httpx.HTTPError as exc:
                    last_error = exc
                    if attempt < self.max_retries - 1:
                        await asyncio.sleep(self.backoff_base_sec * (2**attempt))
                        continue
                    raise RuntimeError(f"Gemini Vision network error: {exc}") from exc

        raise last_error or RuntimeError("Gemini Vision failed after retries")

    async def _call_openrouter(self, b64_image: str, prompt: str) -> dict[str, Any]:
        headers = {
            "Authorization": f"Bearer {self.openrouter_api_key}",
            "Content-Type": "application/json",
        }
        body = {
            "model": self.openrouter_model,
            "temperature": 0.1,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": prompt},
                        {
                            "type": "image_url",
                            "image_url": {"url": f"data:image/jpeg;base64,{b64_image}"},
                        },
                    ],
                }
            ],
        }

        async with httpx.AsyncClient(timeout=self.timeout_sec) as client:
            await self._pace()
            response = await client.post(OPENROUTER_API_URL, headers=headers, json=body)
            response.raise_for_status()
            payload = response.json()
            choices = payload.get("choices") or []
            if not choices:
                raise RuntimeError("OpenRouter Vision returned no choices")
            raw_text = str(choices[0].get("message", {}).get("content") or "")
            parsed = parse_vision_json(raw_text)
            parsed["extractor"] = "openrouter_vlm"
            return parsed

    async def extract_frame_content(
        self, image_path: str, prompt: str | None = None
    ) -> dict[str, Any]:
        if not self.gemini_api_key and not self.openrouter_api_key:
            raise RuntimeError("No vision API key configured")

        path = Path(image_path)
        if not path.is_file():
            raise FileNotFoundError(f"Frame image not found: {image_path}")

        b64_image = base64.b64encode(path.read_bytes()).decode("ascii")
        effective_prompt = prompt or DEFAULT_VISION_PROMPT

        gemini_error: Exception | None = None
        if self.gemini_api_key:
            try:
                return await self._call_gemini(b64_image, effective_prompt)
            except Exception as exc:
                gemini_error = exc
                if not self.openrouter_api_key:
                    raise

        if self.openrouter_api_key:
            return await self._call_openrouter(b64_image, effective_prompt)

        raise gemini_error or RuntimeError("Vision extraction failed")
