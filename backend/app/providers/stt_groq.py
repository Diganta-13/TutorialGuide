import asyncio
from pathlib import Path
from typing import Any

import httpx

from app.core.config import get_settings
from app.providers.base import STTProvider

GROQ_TRANSCRIPTIONS_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
RETRYABLE_STATUS_CODES = {429, 500, 502, 503, 504}


class GroqSTTProvider(STTProvider):
    def __init__(
        self,
        api_key: str | None = None,
        model: str | None = None,
        max_retries: int = 3,
        backoff_base_sec: float = 1.0,
        timeout_sec: float = 120.0,
    ) -> None:
        settings = get_settings()
        self.api_key = (api_key if api_key is not None else settings.groq_api_key).strip()
        self.model = model or settings.groq_stt_model
        self.max_retries = max(1, max_retries)
        self.backoff_base_sec = max(0.0, backoff_base_sec)
        self.timeout_sec = timeout_sec

    def _parse_response(self, payload: dict[str, Any], requested_lang: str | None) -> list[dict[str, Any]]:
        detected_lang = str(payload.get("language") or requested_lang or "unknown")
        raw_segments = payload.get("segments") or []
        segments: list[dict[str, Any]] = []

        if raw_segments:
            for seg in raw_segments:
                text = str(seg.get("text") or "").strip()
                if not text:
                    continue
                start_sec = float(seg.get("start", 0.0))
                end_sec = float(seg.get("end", start_sec))
                if end_sec < start_sec:
                    end_sec = start_sec
                avg_logprob = seg.get("avg_logprob")
                if isinstance(avg_logprob, (int, float)):
                    # Map typical whisper avg_logprob (-2..0) roughly into [0, 1]
                    confidence = max(0.0, min(1.0, round(1.0 + float(avg_logprob) / 2.0, 3)))
                else:
                    confidence = 0.85
                segments.append(
                    {
                        "start_sec": start_sec,
                        "end_sec": end_sec,
                        "text": text,
                        "lang": detected_lang,
                        "confidence": confidence,
                    }
                )
        else:
            full_text = str(payload.get("text") or "").strip()
            if full_text:
                duration = float(payload.get("duration") or 0.0)
                segments.append(
                    {
                        "start_sec": 0.0,
                        "end_sec": max(0.0, duration),
                        "text": full_text,
                        "lang": detected_lang,
                        "confidence": 0.85,
                    }
                )

        return segments

    async def transcribe(self, audio_path: str, language: str | None = None) -> list[dict[str, Any]]:
        if not self.api_key:
            raise RuntimeError("GROQ_API_KEY is not configured")

        path = Path(audio_path)
        if not path.is_file():
            raise FileNotFoundError(f"Audio file not found: {audio_path}")

        audio_bytes = path.read_bytes()
        data: dict[str, Any] = {
            "model": self.model,
            "response_format": "verbose_json",
            "timestamp_granularities[]": "segment",
        }
        if language:
            data["language"] = language

        headers = {"Authorization": f"Bearer {self.api_key}"}
        files = {"file": (path.name, audio_bytes, "audio/mpeg")}

        last_error: Exception | None = None
        async with httpx.AsyncClient(timeout=self.timeout_sec) as client:
            for attempt in range(self.max_retries):
                try:
                    response = await client.post(
                        GROQ_TRANSCRIPTIONS_URL,
                        headers=headers,
                        data=data,
                        files=files,
                    )
                    if response.status_code in RETRYABLE_STATUS_CODES:
                        last_error = RuntimeError(
                            f"Groq STT HTTP {response.status_code}: {response.text[:200]}"
                        )
                        if attempt < self.max_retries - 1:
                            await asyncio.sleep(self.backoff_base_sec * (2**attempt))
                            continue
                        raise last_error

                    response.raise_for_status()
                    payload = response.json()
                    return self._parse_response(payload, language)
                except httpx.HTTPStatusError as exc:
                    raise RuntimeError(
                        f"Groq STT failed with HTTP {exc.response.status_code}: {exc.response.text[:200]}"
                    ) from exc
                except httpx.HTTPError as exc:
                    last_error = exc
                    if attempt < self.max_retries - 1:
                        await asyncio.sleep(self.backoff_base_sec * (2**attempt))
                        continue
                    raise RuntimeError(f"Groq STT network error: {exc}") from exc

        raise last_error or RuntimeError("Groq STT failed after retries")
