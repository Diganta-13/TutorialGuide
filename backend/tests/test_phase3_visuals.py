import asyncio
from pathlib import Path
import sys
from unittest.mock import AsyncMock

import cv2
from fastapi.testclient import TestClient
import httpx
import numpy as np
import pytest

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core import config as config_mod
from app.core import db as db_mod
from app.core.config import Settings, get_settings
from app.main import app
from app.providers.vision_gemini import GeminiVisionProvider, parse_vision_json
from app.services import ingestion_worker as worker_mod
from app.services import session_service as svc_mod
from app.services import visual_service as visual_mod

TEST_TOKEN = "phase3-test-token"


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "phase3.db"
    temp_dir = tmp_path / "temp_media"
    frames_dir = tmp_path / "frames"
    temp_dir.mkdir(parents=True, exist_ok=True)
    frames_dir.mkdir(parents=True, exist_ok=True)

    test_settings = Settings(
        groq_api_key="test-groq",
        gemini_api_key="test-gemini",
        openrouter_api_key="",
        tg_client_token=TEST_TOKEN,
        db_path=str(db_file),
        temp_media_dir=str(temp_dir),
        frames_dir=str(frames_dir),
        temp_ttl_minutes=30,
        max_visual_frames=2,
    )

    monkeypatch.setattr(config_mod, "get_settings", lambda: test_settings)
    monkeypatch.setattr(db_mod, "get_settings", lambda: test_settings)
    monkeypatch.setattr(svc_mod, "get_settings", lambda: test_settings)
    monkeypatch.setattr(worker_mod, "get_settings", lambda: test_settings)
    monkeypatch.setattr(visual_mod, "get_settings", lambda: test_settings)
    app.dependency_overrides[get_settings] = lambda: test_settings

    db_mod.init_db(db_file)
    try:
        with TestClient(app) as client:
            yield client, temp_dir, frames_dir, monkeypatch
    finally:
        app.dependency_overrides.clear()


def _auth_headers() -> dict[str, str]:
    return {"X-TG-Client-Token": TEST_TOKEN}


def _make_sharp_frame(variant: int, bg: int = 240) -> np.ndarray:
    img = np.full((240, 320, 3), bg, dtype=np.uint8)
    color = (20, 20, 20) if bg > 128 else (235, 235, 235)
    if variant == 0:
        cv2.putText(img, "E = mc^2", (20, 80), cv2.FONT_HERSHEY_SIMPLEX, 1.2, color, 3)
        cv2.rectangle(img, (20, 120), (280, 200), color, 3)
    elif variant == 1:
        cv2.circle(img, (100, 120), 60, color, 4)
        cv2.line(img, (180, 40), (300, 210), color, 4)
        cv2.putText(img, "GRAPH", (180, 60), cv2.FONT_HERSHEY_SIMPLEX, 0.9, color, 2)
    else:
        cv2.putText(img, "def f(x):", (15, 60), cv2.FONT_HERSHEY_SIMPLEX, 1.0, color, 2)
        cv2.putText(img, "  return x*x", (15, 115), cv2.FONT_HERSHEY_SIMPLEX, 1.0, color, 2)
        cv2.rectangle(img, (15, 150), (295, 215), color, 2)
    return img


def test_dedupe_and_stabilize_filters_blank_and_keeps_later_duplicate(tmp_path: Path):
    blank = np.full((240, 320, 3), 128, dtype=np.uint8)
    eq1 = _make_sharp_frame(0)
    # Near-duplicate (incremental dot added)
    eq2 = eq1.copy()
    cv2.circle(eq2, (260, 190), 3, (20, 20, 20), -1)
    graph = _make_sharp_frame(1)
    code = _make_sharp_frame(2)

    paths = []
    for name, arr, ts in [
        ("blank.jpg", blank, 1.0),
        ("eq1.jpg", eq1, 5.0),
        ("eq2.jpg", eq2, 8.0),
        ("graph.jpg", graph, 20.0),
        ("code.jpg", code, 40.0),
    ]:
        p = tmp_path / name
        cv2.imwrite(str(p), arr)
        paths.append((p, ts))

    kept_all = visual_mod.dedupe_and_stabilize_frames(paths, max_frames=10)
    timestamps = [ts for _p, ts, _img in kept_all]
    assert 1.0 not in timestamps  # blank rejected
    assert 5.0 not in timestamps  # earlier duplicate dropped
    assert 8.0 in timestamps  # later incremental frame kept
    assert len(kept_all) == 3

    kept_capped = visual_mod.dedupe_and_stabilize_frames(paths, max_frames=2)
    assert len(kept_capped) == 2


def test_classify_dark_mode_and_preprocess():
    dark = _make_sharp_frame(0, bg=20)
    processed_dark, is_dark = visual_mod.classify_dark_mode_and_preprocess(dark)
    assert is_dark is True
    assert processed_dark.shape == dark.shape

    light = _make_sharp_frame(0, bg=240)
    processed_light, is_light_dark = visual_mod.classify_dark_mode_and_preprocess(light)
    assert is_light_dark is False
    assert processed_light.shape == light.shape


def test_parse_vision_json_handles_fences_and_low_confidence():
    fenced = '```json\n{"frame_type": "math", "content_text": "$a^2 + b^2 = c^2$", "confidence": 0.52}\n```'
    parsed = parse_vision_json(fenced)
    assert parsed["frame_type"] == "math"
    assert parsed["content_text"] == "$a^2 + b^2 = c^2$"
    assert parsed["confidence"] == 0.52
    assert parsed["low_confidence"] is True


def test_gemini_vision_retries_429(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    img_path = tmp_path / "f.jpg"
    cv2.imwrite(str(img_path), _make_sharp_frame(0))

    calls = 0

    class _FakeResp:
        def __init__(self, status_code: int, payload: dict):
            self.status_code = status_code
            self._payload = payload
            self.text = str(payload)

        def json(self):
            return self._payload

        def raise_for_status(self):
            if self.status_code >= 400:
                req = httpx.Request("POST", "https://generativelanguage.googleapis.com")
                raise httpx.HTTPStatusError("err", request=req, response=httpx.Response(self.status_code))

    async def _fake_post(self, *args, **kwargs):
        nonlocal calls
        calls += 1
        if calls == 1:
            return _FakeResp(429, {"error": "quota"})
        return _FakeResp(
            200,
            {
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "text": '{"frame_type": "diagram", "content_text": "Unit circle", "confidence": 0.9}'
                                }
                            ]
                        }
                    }
                ]
            },
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", _fake_post)
    monkeypatch.setattr(asyncio, "sleep", AsyncMock())

    provider = GeminiVisionProvider(
        gemini_api_key="key",
        min_interval_sec=0.0,
        max_retries=3,
        backoff_base_sec=0.01,
    )
    out = asyncio.run(provider.extract_frame_content(str(img_path)))
    assert calls == 2
    assert out["frame_type"] == "diagram"
    assert out["extractor"] == "gemini_vlm"
    assert out["low_confidence"] is False


def test_worker_gracefully_degrades_to_partial_when_video_fails(isolated_env):
    client, temp_dir, _frames_dir, monkeypatch = isolated_env

    sample_segments = [
        {
            "start_sec": 0.0,
            "end_sec": 15.0,
            "text": "In this lesson we solve quadratic equations using completing the square.",
            "source": "caption_manual",
            "lang": "en",
            "confidence": 0.95,
        }
    ]
    monkeypatch.setattr(worker_mod, "fetch_best_captions", lambda _vid: (sample_segments, "en"))

    def _boom_video(_url: str, output_dir: Path):
        output_dir.mkdir(parents=True, exist_ok=True)
        (output_dir / "temp.part").write_bytes(b"partial")
        raise RuntimeError("video stream blocked")

    monkeypatch.setattr(worker_mod, "download_video_for_frames", _boom_video)

    res = client.post(
        "/api/v1/sessions/analyze",
        json={"url": "https://youtu.be/visFAIL1234", "title": "Quadratic"},
        headers=_auth_headers(),
    )
    assert res.status_code == 202
    session_id = res.json()["session_id"]
    job_id = res.json()["job_id"]

    job = client.get(f"/api/v1/jobs/{job_id}", headers=_auth_headers()).json()
    assert job["status"] == "partial"
    assert job["stage"] == "transcript_only_partial"
    assert job["chat_ready"] is True
    assert not (temp_dir / session_id).exists()


def test_frames_endpoints_and_delete_cleanup(isolated_env):
    client, _temp_dir, frames_dir, monkeypatch = isolated_env

    sample_segments = [
        {
            "start_sec": 0.0,
            "end_sec": 10.0,
            "text": "Welcome to linear algebra eigenvalues and eigenvectors.",
            "source": "caption_manual",
            "lang": "en",
            "confidence": 0.95,
        }
    ]
    monkeypatch.setattr(worker_mod, "fetch_best_captions", lambda _vid: (sample_segments, "en"))
    monkeypatch.setattr(worker_mod, "download_video_for_frames", lambda _u, d: d / "v.mp4")

    cand_img = frames_dir / "_cand_tmp.jpg"
    cv2.imwrite(str(cand_img), _make_sharp_frame(0))
    monkeypatch.setattr(worker_mod, "extract_candidate_frames", lambda _vp, _od: [(cand_img, 12.5)])
    monkeypatch.setattr(
        worker_mod,
        "dedupe_and_stabilize_frames",
        lambda cands, max_frames=40: [(cand_img, 12.5, _make_sharp_frame(0))],
    )

    class _FakeVision:
        async def extract_frame_content(self, _path: str, prompt: str | None = None):
            return {
                "frame_type": "math",
                "content_text": "$$A v = \\lambda v$$",
                "confidence": 0.6,
                "low_confidence": True,
                "extractor": "gemini_vlm",
            }

    monkeypatch.setattr(worker_mod, "GeminiVisionProvider", _FakeVision)

    created = client.post(
        "/api/v1/sessions/analyze",
        json={"url": "https://youtu.be/visOK123456", "title": "Eigenvalues"},
        headers=_auth_headers(),
    ).json()
    session_id = created["session_id"]

    # Auth required
    assert client.get(f"/api/v1/sessions/{session_id}/frames").status_code == 401

    frames_res = client.get(f"/api/v1/sessions/{session_id}/frames", headers=_auth_headers())
    assert frames_res.status_code == 200
    f_data = frames_res.json()
    assert f_data["count"] == 1
    frame = f_data["frames"][0]
    assert frame["frame_type"] == "math"
    assert frame["low_confidence"] is True
    assert frame["timestamp_sec"] == 12.5

    img_res = client.get(frame["image_url"], headers=_auth_headers())
    assert img_res.status_code == 200
    assert img_res.headers["content-type"].startswith("image/jpeg")

    # Missing frame returns 404
    assert (
        client.get(
            f"/api/v1/sessions/{session_id}/frames/missing-id/image",
            headers=_auth_headers(),
        ).status_code
        == 404
    )

    # Delete removes FRAMES_DIR/<session_id>/
    session_frames_dir = frames_dir / session_id
    assert session_frames_dir.exists()
    del_res = client.delete(f"/api/v1/sessions/{session_id}", headers=_auth_headers())
    assert del_res.status_code == 200
    assert not session_frames_dir.exists()


def test_download_video_for_frames_stops_cleanly_on_403_no_bypass(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    import subprocess

    calls: list[list[str]] = []

    def _fake_run(cmd, capture_output=True, text=True, check=False):
        calls.append(list(cmd))
        return subprocess.CompletedProcess(
            cmd,
            returncode=1,
            stdout="",
            stderr="ERROR: unable to download video data: HTTP Error 403: Forbidden",
        )

    monkeypatch.setattr(visual_mod.subprocess, "run", _fake_run)

    with pytest.raises(RuntimeError, match="no bypass performed"):
        visual_mod.download_video_for_frames(
            "https://www.youtube.com/watch?v=s2st_g8KrzY&list=PL123", tmp_path
        )

    assert len(calls) == 1
    assert "--no-playlist" in calls[0]
    assert "--extractor-args" not in calls[0]
