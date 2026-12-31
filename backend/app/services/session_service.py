from pathlib import Path
import shutil
import sqlite3
from uuid import uuid4

from app.core.config import get_settings
from app.core.db import get_connection
from app.models.schemas import (
    AnalyzeSessionRequest,
    JobStatusResponse,
    PdfSummary,
    SessionDetail,
    SessionFramesResponse,
    SessionListResponse,
    SessionSummary,
    SessionTranscriptResponse,
    TranscriptSegmentResponse,
    VisualFrameResponse,
)
from app.services.canonical import canonicalize_url


def _resolve_ingestion_mode(mode: str) -> str:
    return "live" if mode == "live" else "offline"


def _row_to_job(row: sqlite3.Row, chat_ready: bool) -> JobStatusResponse:
    return JobStatusResponse(
        job_id=row["id"],
        session_id=row["session_id"],
        job_type=row["job_type"],
        status=row["status"],
        stage=row["stage"],
        progress_pct=row["progress_pct"],
        chat_ready=chat_ready,
        error_message=row["error_message"],
        attempts=row["attempts"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _compute_chat_ready(conn: sqlite3.Connection, session_id: str, status: str) -> bool:
    seg_count = conn.execute(
        "SELECT COUNT(*) FROM transcript_segments WHERE session_id = ?;",
        (session_id,),
    ).fetchone()[0]
    return (seg_count > 0) or (status in ("indexed", "partial"))


def _latest_job_row(conn: sqlite3.Connection, session_id: str) -> sqlite3.Row | None:
    return conn.execute(
        """
        SELECT * FROM jobs
        WHERE session_id = ?
        ORDER BY updated_at DESC, rowid DESC
        LIMIT 1;
        """,
        (session_id,),
    ).fetchone()


def create_or_get_session(
    req: AnalyzeSessionRequest,
) -> tuple[dict, JobStatusResponse | None, bool]:
    canonical_key, platform = canonicalize_url(req.url)
    ingestion_mode = _resolve_ingestion_mode(req.mode)

    conn = get_connection()
    try:
        existing = conn.execute(
            "SELECT * FROM sessions WHERE canonical_key = ?;",
            (canonical_key,),
        ).fetchone()

        if existing is not None and existing["status"] != "failed":
            latest_row = _latest_job_row(conn, existing["id"])
            chat_ready = _compute_chat_ready(conn, existing["id"], existing["status"])
            latest_job = _row_to_job(latest_row, chat_ready) if latest_row is not None else None
            return dict(existing), latest_job, True

        job_id = str(uuid4())
        if existing is not None:
            session_id = existing["id"]
            conn.execute(
                """
                UPDATE sessions
                SET url = ?, title = ?, platform = ?, duration_sec = ?,
                    ingestion_mode = ?, status = 'queued',
                    updated_at = datetime('now')
                WHERE id = ?;
                """,
                (req.url, req.title, platform, req.duration_sec, ingestion_mode, session_id),
            )
        else:
            session_id = str(uuid4())
            conn.execute(
                """
                INSERT INTO sessions (
                    id, canonical_key, url, title, platform, duration_sec,
                    ingestion_mode, status, language
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', 'en');
                """,
                (
                    session_id,
                    canonical_key,
                    req.url,
                    req.title,
                    platform,
                    req.duration_sec,
                    ingestion_mode,
                ),
            )

        conn.execute(
            """
            INSERT INTO jobs (
                id, session_id, job_type, status, progress_pct, stage, attempts
            ) VALUES (?, ?, 'analyze', 'queued', 0, 'queued', 0);
            """,
            (job_id, session_id),
        )
        conn.commit()

        session_row = conn.execute(
            "SELECT * FROM sessions WHERE id = ?;",
            (session_id,),
        ).fetchone()
        job_row = conn.execute(
            "SELECT * FROM jobs WHERE id = ?;",
            (job_id,),
        ).fetchone()
        chat_ready = _compute_chat_ready(conn, session_id, session_row["status"])
        return dict(session_row), _row_to_job(job_row, chat_ready), False
    finally:
        conn.close()


def list_sessions(limit: int = 20, offset: int = 0) -> SessionListResponse:
    clamped_limit = max(1, min(limit, 100))
    clamped_offset = max(0, offset)

    conn = get_connection()
    try:
        total = conn.execute("SELECT COUNT(*) FROM sessions;").fetchone()[0]
        rows = conn.execute(
            """
            SELECT * FROM sessions
            ORDER BY updated_at DESC, rowid DESC
            LIMIT ? OFFSET ?;
            """,
            (clamped_limit, clamped_offset),
        ).fetchall()

        items = [
            SessionSummary(
                session_id=row["id"],
                canonical_key=row["canonical_key"],
                url=row["url"],
                title=row["title"],
                platform=row["platform"],
                duration_sec=row["duration_sec"],
                ingestion_mode=row["ingestion_mode"],
                status=row["status"],
                language=row["language"],
                chat_ready=_compute_chat_ready(conn, row["id"], row["status"]),
                created_at=row["created_at"],
                updated_at=row["updated_at"],
            )
            for row in rows
        ]
        return SessionListResponse(
            items=items,
            total=total,
            limit=clamped_limit,
            offset=clamped_offset,
        )
    finally:
        conn.close()


def get_session_detail(session_id: str) -> SessionDetail | None:
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM sessions WHERE id = ?;",
            (session_id,),
        ).fetchone()
        if row is None:
            return None

        seg_count = conn.execute(
            "SELECT COUNT(*) FROM transcript_segments WHERE session_id = ?;",
            (session_id,),
        ).fetchone()[0]
        frame_count = conn.execute(
            "SELECT COUNT(*) FROM visual_frames WHERE session_id = ?;",
            (session_id,),
        ).fetchone()[0]
        pdf_rows = conn.execute(
            """
            SELECT id, language, include_practice, page_count, status, created_at
            FROM generated_pdfs
            WHERE session_id = ?
            ORDER BY created_at DESC;
            """,
            (session_id,),
        ).fetchall()
        latest_row = _latest_job_row(conn, session_id)
        chat_ready = (seg_count > 0) or (row["status"] in ("indexed", "partial"))

        return SessionDetail(
            session_id=row["id"],
            canonical_key=row["canonical_key"],
            url=row["url"],
            title=row["title"],
            platform=row["platform"],
            duration_sec=row["duration_sec"],
            ingestion_mode=row["ingestion_mode"],
            status=row["status"],
            language=row["language"],
            chat_ready=chat_ready,
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            transcript_segment_count=seg_count,
            visual_frame_count=frame_count,
            pdfs=[
                PdfSummary(
                    pdf_id=p["id"],
                    language=p["language"],
                    include_practice=bool(p["include_practice"]),
                    page_count=p["page_count"],
                    status=p["status"],
                    created_at=p["created_at"],
                )
                for p in pdf_rows
            ],
            latest_job=_row_to_job(latest_row, chat_ready) if latest_row is not None else None,
        )
    finally:
        conn.close()


def _safe_remove_file(raw_path: str | None) -> None:
    if not raw_path:
        return
    try:
        target = Path(raw_path)
        if target.is_file():
            target.unlink(missing_ok=True)
        elif target.is_dir():
            shutil.rmtree(target, ignore_errors=True)
    except OSError:
        pass


def delete_session(session_id: str) -> bool:
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT id FROM sessions WHERE id = ?;",
            (session_id,),
        ).fetchone()
        if row is None:
            return False

        crop_rows = conn.execute(
            "SELECT crop_path FROM visual_frames WHERE session_id = ? AND crop_path IS NOT NULL;",
            (session_id,),
        ).fetchall()
        pdf_rows = conn.execute(
            "SELECT file_path FROM generated_pdfs WHERE session_id = ? AND file_path IS NOT NULL;",
            (session_id,),
        ).fetchall()

        conn.execute("DELETE FROM sessions WHERE id = ?;", (session_id,))
        conn.commit()
    finally:
        conn.close()

    for r in crop_rows:
        _safe_remove_file(r["crop_path"])
    for r in pdf_rows:
        _safe_remove_file(r["file_path"])

    temp_session_dir = get_settings().resolved_temp_media_dir() / session_id
    if temp_session_dir.exists() and temp_session_dir.is_dir():
        shutil.rmtree(temp_session_dir, ignore_errors=True)

    frames_session_dir = get_settings().resolved_frames_dir() / session_id
    if frames_session_dir.exists() and frames_session_dir.is_dir():
        shutil.rmtree(frames_session_dir, ignore_errors=True)

    return True


def get_job_status(job_id: str) -> JobStatusResponse | None:
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM jobs WHERE id = ?;",
            (job_id,),
        ).fetchone()
        if row is None:
            return None

        chat_ready = _compute_chat_ready(conn, row["session_id"], row["status"])
        return _row_to_job(row, chat_ready)
    finally:
        conn.close()


def get_session_transcript(session_id: str) -> SessionTranscriptResponse | None:
    conn = get_connection()
    try:
        exists = conn.execute(
            "SELECT 1 FROM sessions WHERE id = ?;",
            (session_id,),
        ).fetchone()
        if exists is None:
            return None

        rows = conn.execute(
            """
            SELECT id, start_sec, end_sec, text, source, confidence
            FROM transcript_segments
            WHERE session_id = ?
            ORDER BY start_sec ASC, end_sec ASC;
            """,
            (session_id,),
        ).fetchall()

        segments = [
            TranscriptSegmentResponse(
                segment_id=r["id"],
                start_sec=r["start_sec"],
                end_sec=r["end_sec"],
                text=r["text"],
                source=r["source"],
                confidence=r["confidence"],
            )
            for r in rows
        ]
        return SessionTranscriptResponse(
            session_id=session_id,
            count=len(segments),
            segments=segments,
        )
    finally:
        conn.close()


def get_session_frames(session_id: str) -> SessionFramesResponse | None:
    conn = get_connection()
    try:
        exists = conn.execute(
            "SELECT 1 FROM sessions WHERE id = ?;",
            (session_id,),
        ).fetchone()
        if exists is None:
            return None

        rows = conn.execute(
            """
            SELECT id, timestamp_sec, frame_type, extractor, content_text,
                   confidence, low_confidence
            FROM visual_frames
            WHERE session_id = ?
            ORDER BY timestamp_sec ASC, rowid ASC;
            """,
            (session_id,),
        ).fetchall()

        frames = [
            VisualFrameResponse(
                id=r["id"],
                timestamp_sec=r["timestamp_sec"],
                frame_type=r["frame_type"],
                extractor=r["extractor"],
                content_text=r["content_text"],
                confidence=r["confidence"],
                low_confidence=bool(r["low_confidence"]),
                image_url=f"/api/v1/sessions/{session_id}/frames/{r['id']}/image",
            )
            for r in rows
        ]
        return SessionFramesResponse(
            session_id=session_id,
            count=len(frames),
            frames=frames,
        )
    finally:
        conn.close()


def get_frame_image_path(session_id: str, frame_id: str) -> Path | None:
    # Strict path-traversal protection
    if (
        not session_id
        or not frame_id
        or "/" in session_id
        or "\\" in session_id
        or ".." in session_id
        or "/" in frame_id
        or "\\" in frame_id
        or ".." in frame_id
    ):
        return None

    frames_root = get_settings().resolved_frames_dir().resolve()
    candidate = (frames_root / session_id / f"{frame_id}.jpg").resolve()
    try:
        candidate.relative_to(frames_root)
    except ValueError:
        return None

    if not candidate.is_file():
        return None
    return candidate
