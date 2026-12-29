from contextlib import asynccontextmanager
import shutil

from fastapi import Depends, FastAPI
from fastapi.exceptions import HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api import jobs, sessions
from app.core.cleanup import cleanup_expired_temp_media
from app.core.config import get_settings
from app.core.db import get_connection, init_db
from app.core.security import verify_client_token

settings = get_settings()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    cleanup_expired_temp_media(
        temp_dir=settings.resolved_temp_media_dir(),
        ttl_minutes=settings.temp_ttl_minutes,
    )
    yield


app = FastAPI(
    title=settings.app_name,
    version=settings.version,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^(chrome-extension://[a-z]{32}|http://(127\.0\.0\.1|localhost)(:\d+)?)$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(HTTPException)
async def http_exception_handler(_request, exc: HTTPException):
    if isinstance(exc.detail, dict) and "error" in exc.detail:
        return JSONResponse(status_code=exc.status_code, content=exc.detail)
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error": {
                "code": f"HTTP_{exc.status_code}",
                "message": str(exc.detail),
                "details": None,
            }
        },
    )


@app.get("/health")
def health() -> dict[str, str | bool]:
    db_status = "ready"
    try:
        conn = get_connection()
        try:
            conn.execute("SELECT 1;")
        finally:
            conn.close()
    except Exception:
        db_status = "error"

    return {
        "status": "ok",
        "version": settings.version,
        "db": db_status,
        "ffmpeg": shutil.which("ffmpeg") is not None,
    }


app.include_router(sessions.router, prefix="/api/v1")
app.include_router(jobs.router, prefix="/api/v1")


@app.get("/api/v1/auth-check", dependencies=[Depends(verify_client_token)])
def auth_check() -> dict[str, bool]:
    return {"authenticated": True}
