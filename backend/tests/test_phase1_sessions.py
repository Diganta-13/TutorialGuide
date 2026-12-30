import os
from pathlib import Path
import sys
import time

from fastapi.testclient import TestClient
import pytest

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.api import sessions as sessions_api_mod
from app.core import config as config_mod
from app.core import db as db_mod
from app.core.cleanup import cleanup_expired_temp_media
from app.core.config import Settings, get_settings
from app.main import app
from app.services import session_service as svc_mod
from app.services.canonical import canonicalize_url

TEST_TOKEN = "phase1-test-token"


@pytest.fixture()
def isolated_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "phase1.db"
    temp_dir = tmp_path / "temp_media"
    temp_dir.mkdir(parents=True, exist_ok=True)

    test_settings = Settings(
        tg_client_token=TEST_TOKEN,
        db_path=str(db_file),
        temp_media_dir=str(temp_dir),
        temp_ttl_minutes=30,
    )

    monkeypatch.setattr(config_mod, "get_settings", lambda: test_settings)
    monkeypatch.setattr(db_mod, "get_settings", lambda: test_settings)
    monkeypatch.setattr(svc_mod, "get_settings", lambda: test_settings)
    monkeypatch.setattr(sessions_api_mod, "run_ingestion_job", lambda *args, **kwargs: None)
    app.dependency_overrides[get_settings] = lambda: test_settings

    db_mod.init_db(db_file)
    try:
        with TestClient(app) as client:
            yield client, temp_dir
    finally:
        app.dependency_overrides.clear()


def _auth_headers() -> dict[str, str]:
    return {"X-TG-Client-Token": TEST_TOKEN}


def test_canonicalize_youtube_equivalences():
    video_id = "dQw4w9WgXcQ"
    urls = [
        f"https://www.youtube.com/watch?v={video_id}&t=120s&list=PL123&index=2&feature=share",
        f"https://youtu.be/{video_id}?si=abc123&t=45",
        f"https://www.youtube.com/embed/{video_id}?start=30",
        f"https://youtube.com/shorts/{video_id}?si=xyz",
        f"https://m.youtube.com/watch?v={video_id}&pp=ygUX",
    ]
    results = [canonicalize_url(u) for u in urls]
    assert all(r == (f"yt:{video_id}", "youtube") for r in results)


def test_canonicalize_vimeo_and_generic():
    assert canonicalize_url("https://vimeo.com/123456789?share=copy") == (
        "vimeo:123456789",
        "vimeo",
    )
    assert canonicalize_url("https://player.vimeo.com/video/123456789") == (
        "vimeo:123456789",
        "vimeo",
    )

    k1, p1 = canonicalize_url("HTTPS://Example.COM/course/1?lesson=2&utm_source=x&t=10#top")
    k2, p2 = canonicalize_url("https://example.com/course/1/?lesson=2&fbclid=abc")
    assert p1 == "generic" and p2 == "generic"
    assert k1.startswith("url:") and len(k1) == 20
    assert k1 == k2


@pytest.mark.parametrize("bad_url", ["", "ftp://example.com/v.mp4", "not-a-url", "javascript:alert(1)"])
def test_canonicalize_rejects_invalid_urls(bad_url: str):
    with pytest.raises(ValueError):
        canonicalize_url(bad_url)


def test_invalid_url_returns_400_envelope(isolated_client):
    client, _ = isolated_client
    res = client.post(
        "/api/v1/sessions/analyze",
        json={"url": "ftp://example.com/video.mp4"},
        headers=_auth_headers(),
    )
    assert res.status_code == 400
    body = res.json()
    assert body["error"]["code"] == "INVALID_URL"
    assert "message" in body["error"]


def test_phase1_endpoints_require_valid_token(isolated_client):
    client, _ = isolated_client
    bad_headers = {"X-TG-Client-Token": "wrong-token"}

    checks = [
        ("POST", "/api/v1/sessions/analyze", {"url": "https://youtu.be/dQw4w9WgXcQ"}),
        ("GET", "/api/v1/sessions", None),
        ("GET", "/api/v1/sessions/does-not-exist", None),
        ("DELETE", "/api/v1/sessions/does-not-exist", None),
        ("GET", "/api/v1/jobs/does-not-exist", None),
    ]
    for method, path, payload in checks:
        res_missing = client.request(method, path, json=payload)
        assert res_missing.status_code == 401
        assert res_missing.json()["error"]["code"] == "INVALID_TOKEN"

        res_wrong = client.request(method, path, json=payload, headers=bad_headers)
        assert res_wrong.status_code == 401
        assert res_wrong.json()["error"]["code"] == "INVALID_TOKEN"


def test_analyze_creates_then_caches_equivalent_youtube_url(isolated_client):
    client, _ = isolated_client

    first = client.post(
        "/api/v1/sessions/analyze",
        json={
            "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90s&list=PL123",
            "title": "Sample Lecture",
            "duration_sec": 600,
        },
        headers=_auth_headers(),
    )
    assert first.status_code == 202
    first_data = first.json()
    assert first_data["cached"] is False
    assert first_data["canonical_key"] == "yt:dQw4w9WgXcQ"
    assert first_data["status"] == "queued"
    assert first_data["ingestion_mode"] == "offline"
    assert first_data["job_id"]

    second = client.post(
        "/api/v1/sessions/analyze",
        json={"url": "https://youtu.be/dQw4w9WgXcQ?si=sharetoken"},
        headers=_auth_headers(),
    )
    assert second.status_code == 200
    second_data = second.json()
    assert second_data["cached"] is True
    assert second_data["session_id"] == first_data["session_id"]
    assert second_data["canonical_key"] == "yt:dQw4w9WgXcQ"


def test_list_detail_and_job_endpoints(isolated_client):
    client, _ = isolated_client

    created = client.post(
        "/api/v1/sessions/analyze",
        json={"url": "https://youtu.be/abc123DEF45", "title": "Math 101"},
        headers=_auth_headers(),
    ).json()
    session_id = created["session_id"]
    job_id = created["job_id"]

    listing = client.get("/api/v1/sessions?limit=10&offset=0", headers=_auth_headers())
    assert listing.status_code == 200
    list_data = listing.json()
    assert list_data["total"] == 1
    assert list_data["limit"] == 10
    assert list_data["offset"] == 0
    assert list_data["items"][0]["session_id"] == session_id
    assert list_data["items"][0]["chat_ready"] is False

    detail = client.get(f"/api/v1/sessions/{session_id}", headers=_auth_headers())
    assert detail.status_code == 200
    detail_data = detail.json()
    assert detail_data["transcript_segment_count"] == 0
    assert detail_data["visual_frame_count"] == 0
    assert detail_data["pdfs"] == []
    assert detail_data["latest_job"]["job_id"] == job_id
    assert detail_data["chat_ready"] is False

    job = client.get(f"/api/v1/jobs/{job_id}", headers=_auth_headers())
    assert job.status_code == 200
    job_data = job.json()
    assert job_data["job_id"] == job_id
    assert job_data["session_id"] == session_id
    assert job_data["job_type"] == "analyze"
    assert job_data["status"] == "queued"
    assert job_data["progress_pct"] == 0
    assert job_data["chat_ready"] is False


def test_delete_session_cascades_and_removes_temp_dir(isolated_client):
    client, temp_dir = isolated_client

    created = client.post(
        "/api/v1/sessions/analyze",
        json={"url": "https://youtu.be/zzz999YYY88"},
        headers=_auth_headers(),
    ).json()
    session_id = created["session_id"]
    job_id = created["job_id"]

    session_temp = temp_dir / session_id
    session_temp.mkdir(parents=True, exist_ok=True)
    (session_temp / "chunk.wav").write_bytes(b"audio")

    deleted = client.delete(f"/api/v1/sessions/{session_id}", headers=_auth_headers())
    assert deleted.status_code == 200
    assert deleted.json() == {"deleted": True, "session_id": session_id}
    assert not session_temp.exists()

    assert client.get(f"/api/v1/sessions/{session_id}", headers=_auth_headers()).status_code == 404
    assert client.get(f"/api/v1/jobs/{job_id}", headers=_auth_headers()).status_code == 404
    assert client.delete(f"/api/v1/sessions/{session_id}", headers=_auth_headers()).status_code == 404


def test_cleanup_expired_temp_media(tmp_path: Path):
    temp_dir = tmp_path / "media"
    temp_dir.mkdir()

    old_file = temp_dir / "old.wav"
    old_file.write_bytes(b"old")
    old_dir = temp_dir / "old_session"
    old_dir.mkdir()
    (old_dir / "frame.jpg").write_bytes(b"img")

    fresh_file = temp_dir / "fresh.wav"
    fresh_file.write_bytes(b"fresh")

    old_time = time.time() - (60 * 60)
    os.utime(old_file, (old_time, old_time))
    os.utime(old_dir, (old_time, old_time))

    removed = cleanup_expired_temp_media(temp_dir, ttl_minutes=30)
    assert removed == 2
    assert temp_dir.exists()
    assert not old_file.exists()
    assert not old_dir.exists()
    assert fresh_file.exists()
