import asyncio
from pathlib import Path
import sys
from unittest.mock import AsyncMock

from fastapi.testclient import TestClient
import httpx
import pytest

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.api import sessions as sessions_api_mod
from app.core import config as config_mod
from app.core import db as db_mod
from app.core.config import Settings, get_settings
from app.main import app
from app.providers.stt_groq import GroqSTTProvider
from app.services import caption_service as caption_mod
from app.services import ingestion_worker as worker_mod
from app.services import session_service as svc_mod
from app.services.audio_service import LoginRequiredError, dedupe_overlapping_segments

TEST_TOKEN = "phase2-test-token"


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "phase2.db"
    temp_dir = tmp_path / "temp_media"
    temp_dir.mkdir(parents=True, exist_ok=True)

    test_settings = Settings(
        groq_api_key="test-groq-key",
        gemini_api_key="",
        openrouter_api_key="",
        tg_client_token=TEST_TOKEN,
        db_path=str(db_file),
        temp_media_dir=str(temp_dir),
        frames_dir=str(tmp_path / "frames"),
        temp_ttl_minutes=30,
    )

    monkeypatch.setattr(config_mod, "get_settings", lambda: test_settings)
    monkeypatch.setattr(db_mod, "get_settings", lambda: test_settings)
    monkeypatch.setattr(svc_mod, "get_settings", lambda: test_settings)
    monkeypatch.setattr(worker_mod, "get_settings", lambda: test_settings)
    app.dependency_overrides[get_settings] = lambda: test_settings

    db_mod.init_db(db_file)
    try:
        with TestClient(app) as client:
            yield client, temp_dir, monkeypatch
    finally:
        app.dependency_overrides.clear()


def _auth_headers() -> dict[str, str]:
    return {"X-TG-Client-Token": TEST_TOKEN}


class _FakeTranscript:
    def __init__(self, language_code: str, is_generated: bool, items: list[dict]):
        self.language_code = language_code
        self.is_generated = is_generated
        self._items = items

    def fetch(self):
        return self._items


def test_is_caption_usable_filters_junk():
    assert caption_mod.is_caption_usable([]) is False
    assert (
        caption_mod.is_caption_usable(
            [{"start_sec": 0.0, "end_sec": 60.0, "text": "[Music] (Applause)"}]
        )
        is False
    )
    assert (
        caption_mod.is_caption_usable(
            [
                {"start_sec": 0.0, "end_sec": 2.0, "text": "hello"},
                {"start_sec": 300.0, "end_sec": 302.0, "text": "bye"},
            ]
        )
        is False
    )
    assert (
        caption_mod.is_caption_usable(
            [
                {
                    "start_sec": 0.0,
                    "end_sec": 30.0,
                    "text": "Today we learn derivatives and the chain rule step by step.",
                }
            ]
        )
        is True
    )


def test_fetch_best_captions_prefers_manual_over_auto(monkeypatch: pytest.MonkeyPatch):
    auto_en = _FakeTranscript(
        "en",
        True,
        [{"start": 0.0, "duration": 20.0, "text": "auto generated transcript with plenty of words here"}],
    )
    manual_bn = _FakeTranscript(
        "bn",
        False,
        [{"start": 0.0, "duration": 20.0, "text": "আজকের ক্লাসে আমরা ডেরিভেটিভ এবং চেইন রুল শিখব বিস্তারিত"}],
    )
    monkeypatch.setattr(caption_mod, "_list_transcripts", lambda _vid: [auto_en, manual_bn])

    result = caption_mod.fetch_best_captions("dQw4w9WgXcQ")
    assert result is not None
    segments, lang = result
    assert lang == "bn"
    assert segments[0]["source"] == "caption_manual"


def test_dedupe_overlapping_segments_removes_boundary_duplicates():
    segments = [
        {"start_sec": 594.0, "end_sec": 598.0, "text": "So the derivative of sin x is cos x."},
        {"start_sec": 595.2, "end_sec": 599.0, "text": "So the derivative of sin x is cos x"},
        {"start_sec": 600.0, "end_sec": 605.0, "text": "Now let us test the cosine rule."},
    ]
    deduped = dedupe_overlapping_segments(segments, overlap_sec=5.0)
    assert len(deduped) == 2
    assert deduped[0]["start_sec"] == 594.0
    assert deduped[1]["start_sec"] == 600.0


def test_groq_stt_retries_on_429_and_parses_verbose_json(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    audio_file = tmp_path / "chunk_000.mp3"
    audio_file.write_bytes(b"fake-mp3-data")

    call_count = 0

    class _FakeResponse:
        def __init__(self, status_code: int, payload: dict):
            self.status_code = status_code
            self._payload = payload
            self.text = str(payload)

        def json(self):
            return self._payload

        def raise_for_status(self):
            if self.status_code >= 400:
                req = httpx.Request("POST", "https://api.groq.com/openai/v1/audio/transcriptions")
                raise httpx.HTTPStatusError("err", request=req, response=httpx.Response(self.status_code))

    async def _fake_post(self, *args, **kwargs):
        nonlocal call_count
        call_count += 1
        if call_count == 1:
            return _FakeResponse(429, {"error": "rate limit"})
        return _FakeResponse(
            200,
            {
                "language": "english",
                "segments": [
                    {"start": 0.0, "end": 4.2, "text": " Welcome to lecture one.", "avg_logprob": -0.2},
                    {"start": 4.2, "end": 9.0, "text": " We use Big O notation.", "avg_logprob": -0.4},
                ],
            },
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", _fake_post)
    monkeypatch.setattr(asyncio, "sleep", AsyncMock())

    provider = GroqSTTProvider(api_key="test-key", max_retries=3, backoff_base_sec=0.01)
    segments = asyncio.run(provider.transcribe(str(audio_file)))

    assert call_count == 2
    assert len(segments) == 2
    assert segments[0]["text"] == "Welcome to lecture one."
    assert segments[0]["lang"] == "english"
    assert segments[1]["start_sec"] == 4.2


def test_run_ingestion_job_captions_success_sets_chat_ready(isolated_env):
    client, _temp_dir, monkeypatch = isolated_env

    sample_segments = [
        {
            "start_sec": 0.0,
            "end_sec": 12.0,
            "text": "First we define a limit and continuity on an interval.",
            "source": "caption_manual",
            "lang": "en",
            "confidence": 0.95,
        },
        {
            "start_sec": 12.0,
            "end_sec": 25.0,
            "text": "Next we compute the derivative from first principles.",
            "source": "caption_manual",
            "lang": "en",
            "confidence": 0.95,
        },
    ]
    monkeypatch.setattr(worker_mod, "fetch_best_captions", lambda _vid: (sample_segments, "en"))
    monkeypatch.setattr(worker_mod, "_run_visual_stage", lambda *args, **kwargs: (True, None))

    res = client.post(
        "/api/v1/sessions/analyze",
        json={"url": "https://youtu.be/dQw4w9WgXcQ", "title": "Calculus Intro"},
        headers=_auth_headers(),
    )
    assert res.status_code == 202
    data = res.json()
    session_id = data["session_id"]
    job_id = data["job_id"]

    job = client.get(f"/api/v1/jobs/{job_id}", headers=_auth_headers())
    assert job.status_code == 200
    job_data = job.json()
    assert job_data["status"] == "indexed"
    assert job_data["stage"] == "completed"
    assert job_data["progress_pct"] == 100
    assert job_data["chat_ready"] is True

    transcript = client.get(f"/api/v1/sessions/{session_id}/transcript", headers=_auth_headers())
    assert transcript.status_code == 200
    t_data = transcript.json()
    assert t_data["session_id"] == session_id
    assert t_data["count"] == 2
    assert t_data["segments"][0]["start_sec"] == 0.0
    assert t_data["segments"][0]["source"] == "caption_manual"


def test_run_ingestion_job_login_required_cleans_temp_dir(isolated_env):
    client, temp_dir, monkeypatch = isolated_env

    monkeypatch.setattr(worker_mod, "fetch_best_captions", lambda _vid: None)

    def _fake_download(_url: str, output_dir: Path):
        output_dir.mkdir(parents=True, exist_ok=True)
        (output_dir / "partial.part").write_bytes(b"tmp")
        raise LoginRequiredError("LOGIN_REQUIRED: private video")

    monkeypatch.setattr(worker_mod, "download_audio", _fake_download)

    res = client.post(
        "/api/v1/sessions/analyze",
        json={"url": "https://youtu.be/privVID1234", "title": "Private Lecture"},
        headers=_auth_headers(),
    )
    assert res.status_code == 202
    session_id = res.json()["session_id"]
    job_id = res.json()["job_id"]

    job = client.get(f"/api/v1/jobs/{job_id}", headers=_auth_headers())
    assert job.status_code == 200
    job_data = job.json()
    assert job_data["status"] == "failed"
    assert job_data["stage"] == "login_required"
    assert "LOGIN_REQUIRED" in job_data["error_message"]
    assert not (temp_dir / session_id).exists()


def test_transcript_endpoint_requires_token(isolated_env):
    client, _temp_dir, monkeypatch = isolated_env
    monkeypatch.setattr(sessions_api_mod, "run_ingestion_job", lambda *args, **kwargs: None)

    res = client.get("/api/v1/sessions/any-id/transcript")
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "INVALID_TOKEN"
