from pathlib import Path
import sqlite3
import sys

from fastapi import Depends, FastAPI, HTTPException
from fastapi.testclient import TestClient
import pytest

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.config import Settings, get_settings
from app.core.db import get_connection, init_db
from app.core.security import verify_client_token
from app.main import app


EXPECTED_TABLES = {
    "sessions",
    "jobs",
    "transcript_segments",
    "visual_frames",
    "chat_messages",
    "generated_pdfs",
}


def test_health_endpoint_returns_expected_keys():
    with TestClient(app) as client:
        response = client.get("/health")

    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["version"] == "0.1.0"
    assert data["db"] == "ready"
    assert isinstance(data["ffmpeg"], bool)


def test_init_db_creates_all_six_tables_with_wal(tmp_path: Path):
    db_file = tmp_path / "test_tutorial_guide.db"
    init_db(db_file)

    conn = get_connection(db_file)
    try:
        mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
        assert str(mode).lower() == "wal"

        rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%';"
        ).fetchall()
        table_names = {row[0] for row in rows}
    finally:
        conn.close()

    assert EXPECTED_TABLES.issubset(table_names)
    assert len(EXPECTED_TABLES & table_names) == 6


def test_verify_client_token_rejects_missing_and_wrong_tokens():
    settings = Settings(tg_client_token="secret-test-token")

    with pytest.raises(HTTPException) as missing_exc:
        verify_client_token(x_tg_client_token=None, settings=settings)
    assert missing_exc.value.status_code == 401
    assert missing_exc.value.detail["error"]["code"] == "INVALID_TOKEN"

    with pytest.raises(HTTPException) as wrong_exc:
        verify_client_token(x_tg_client_token="wrong-token", settings=settings)
    assert wrong_exc.value.status_code == 401
    assert wrong_exc.value.detail["error"]["code"] == "INVALID_TOKEN"

    assert verify_client_token(x_tg_client_token="secret-test-token", settings=settings) == "secret-test-token"


def test_api_v1_route_enforces_token_error_envelope():
    test_app = FastAPI()

    @test_app.get("/api/v1/ping", dependencies=[Depends(verify_client_token)])
    def ping():
        return {"ok": True}

    test_app.dependency_overrides[get_settings] = lambda: Settings(tg_client_token="expected-token")

    client = TestClient(test_app)
    res_missing = client.get("/api/v1/ping")
    assert res_missing.status_code == 401
    assert res_missing.json()["detail"]["error"]["code"] == "INVALID_TOKEN"

    res_wrong = client.get("/api/v1/ping", headers={"X-TG-Client-Token": "bad"})
    assert res_wrong.status_code == 401

    res_ok = client.get("/api/v1/ping", headers={"X-TG-Client-Token": "expected-token"})
    assert res_ok.status_code == 200
    assert res_ok.json() == {"ok": True}


def test_main_app_auth_check_returns_standard_error_envelope():
    with TestClient(app) as client:
        res = client.get("/api/v1/auth-check")
        assert res.status_code == 401
        body = res.json()
        assert body["error"]["code"] == "INVALID_TOKEN"
        assert "message" in body["error"]

        ok = client.get(
            "/api/v1/auth-check",
            headers={"X-TG-Client-Token": get_settings().tg_client_token},
        )
        assert ok.status_code == 200
        assert ok.json() == {"authenticated": True}
