import asyncio
from pathlib import Path
import shutil
from typing import Any
from uuid import uuid4

from app.core.config import get_settings
from app.core.db import get_connection
from app.providers.stt_groq import GroqSTTProvider
from app.services.audio_service import (
    LoginRequiredError,
    dedupe_overlapping_segments,
    download_audio,
    split_audio_chunks,
)
from app.services.canonical import canonicalize_url
from app.services.caption_service import fetch_best_captions


def _update_progress(
    session_id: str,
    job_id: str,
    *,
    status: str,
    stage: str,
    progress_pct: int,
    error_message: str | None = None,
    language: str | None = None,
) -> None:
    conn = get_connection()
    try:
        if language:
            conn.execute(
                """
                UPDATE sessions
                SET status = ?, language = ?, updated_at = datetime('now')
                WHERE id = ?;
                """,
                (status, language, session_id),
            )
        else:
            conn.execute(
                """
                UPDATE sessions
                SET status = ?, updated_at = datetime('now')
                WHERE id = ?;
                """,
                (status, session_id),
            )

        conn.execute(
            """
            UPDATE jobs
            SET status = ?, stage = ?, progress_pct = ?, error_message = ?,
                updated_at = datetime('now')
            WHERE id = ?;
            """,
            (status, stage, int(max(0, min(100, progress_pct))), error_message, job_id),
        )
        conn.commit()
    finally:
        conn.close()


def _save_transcript_segments(session_id: str, segments: list[dict[str, Any]]) -> None:
    conn = get_connection()
    try:
        conn.execute("DELETE FROM transcript_segments WHERE session_id = ?;", (session_id,))
        conn.executemany(
            """
            INSERT INTO transcript_segments (
                id, session_id, start_sec, end_sec, text, source, confidence
            ) VALUES (?, ?, ?, ?, ?, ?, ?);
            """,
            [
                (
                    str(uuid4()),
                    session_id,
                    float(seg["start_sec"]),
                    float(seg["end_sec"]),
                    str(seg["text"]).strip(),
                    str(seg.get("source", "groq_whisper")),
                    seg.get("confidence"),
                )
                for seg in segments
                if str(seg.get("text", "")).strip()
            ],
        )
        conn.commit()
    finally:
        conn.close()


def _transcribe_chunks(
    chunks: list[tuple[Path, float]],
    session_id: str,
    job_id: str,
) -> tuple[list[dict[str, Any]], str]:
    stt = GroqSTTProvider()
    all_segments: list[dict[str, Any]] = []
    detected_lang = "en"
    total = max(1, len(chunks))

    for idx, (chunk_path, offset_sec) in enumerate(chunks):
        pct = 50 + int(((idx + 1) / total) * 35)
        _update_progress(
            session_id,
            job_id,
            status="ingesting",
            stage="transcribing_audio",
            progress_pct=min(85, pct),
        )
        chunk_segments = asyncio.run(stt.transcribe(str(chunk_path)))
        for seg in chunk_segments:
            if seg.get("lang") and seg["lang"] != "unknown":
                detected_lang = str(seg["lang"])
            all_segments.append(
                {
                    "start_sec": round(float(seg["start_sec"]) + offset_sec, 3),
                    "end_sec": round(float(seg["end_sec"]) + offset_sec, 3),
                    "text": str(seg["text"]).strip(),
                    "source": "groq_whisper",
                    "confidence": seg.get("confidence"),
                }
            )

    deduped = dedupe_overlapping_segments(all_segments, overlap_sec=5.0)
    return deduped, detected_lang


def run_ingestion_job(session_id: str, job_id: str, url: str, platform: str) -> None:
    """Background Mode A ingestion worker (captions first, Groq Whisper fallback)."""
    temp_session_dir = get_settings().resolved_temp_media_dir() / session_id
    try:
        _update_progress(
            session_id,
            job_id,
            status="ingesting",
            stage="checking_captions",
            progress_pct=15,
        )

        segments: list[dict[str, Any]] | None = None
        detected_lang: str | None = None

        if platform == "youtube":
            try:
                canonical_key, _ = canonicalize_url(url)
                video_id = canonical_key.split(":", 1)[1] if canonical_key.startswith("yt:") else ""
            except ValueError:
                video_id = ""

            if video_id:
                caption_result = fetch_best_captions(video_id)
                if caption_result is not None:
                    segments, detected_lang = caption_result
                    _update_progress(
                        session_id,
                        job_id,
                        status="ingesting",
                        stage="saving_transcript",
                        progress_pct=85,
                        language=detected_lang,
                    )

        if segments is None:
            _update_progress(
                session_id,
                job_id,
                status="ingesting",
                stage="downloading_audio",
                progress_pct=30,
            )
            audio_path = download_audio(url, temp_session_dir)

            _update_progress(
                session_id,
                job_id,
                status="ingesting",
                stage="chunking_audio",
                progress_pct=45,
            )
            chunk_dir = temp_session_dir / "chunks"
            chunks = split_audio_chunks(audio_path, chunk_dir, chunk_sec=600, overlap_sec=5)
            segments, detected_lang = _transcribe_chunks(chunks, session_id, job_id)

        if not segments:
            _update_progress(
                session_id,
                job_id,
                status="partial",
                stage="done_no_speech",
                progress_pct=100,
                language=detected_lang,
            )
            return

        _save_transcript_segments(session_id, segments)
        _update_progress(
            session_id,
            job_id,
            status="indexed",
            stage="transcript_ready",
            progress_pct=100,
            language=detected_lang,
        )
    except LoginRequiredError:
        _update_progress(
            session_id,
            job_id,
            status="failed",
            stage="login_required",
            progress_pct=100,
            error_message="LOGIN_REQUIRED: Direct fetch blocked. Use Mode B Live Capture.",
        )
    except Exception as exc:
        _update_progress(
            session_id,
            job_id,
            status="failed",
            stage="failed",
            progress_pct=100,
            error_message=str(exc)[:400],
        )
    finally:
        if temp_session_dir.exists():
            shutil.rmtree(temp_session_dir, ignore_errors=True)
