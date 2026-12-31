import asyncio
from pathlib import Path
import shutil
from typing import Any
from uuid import uuid4

from app.core.config import get_settings
from app.core.db import get_connection
from app.providers.stt_groq import GroqSTTProvider
from app.providers.vision_gemini import GeminiVisionProvider
from app.services.audio_service import (
    LoginRequiredError,
    dedupe_overlapping_segments,
    download_audio,
    split_audio_chunks,
)
from app.services.canonical import canonicalize_url
from app.services.caption_service import fetch_best_captions
from app.services.visual_service import (
    classify_dark_mode_and_preprocess,
    dedupe_and_stabilize_frames,
    download_video_for_frames,
    extract_candidate_frames,
    save_frame_crop,
)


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


def _save_visual_frame(session_id: str, frame_record: dict[str, Any]) -> None:
    conn = get_connection()
    try:
        conn.execute(
            """
            INSERT INTO visual_frames (
                id, session_id, timestamp_sec, frame_type, extractor,
                content_text, confidence, low_confidence, crop_path
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
            """,
            (
                frame_record["id"],
                session_id,
                float(frame_record["timestamp_sec"]),
                str(frame_record["frame_type"]),
                str(frame_record["extractor"]),
                str(frame_record.get("content_text") or ""),
                float(frame_record["confidence"]),
                1 if frame_record["low_confidence"] else 0,
                str(frame_record["crop_path"]),
            ),
        )
        conn.commit()
    finally:
        conn.close()


def _clear_session_frames(session_id: str) -> None:
    conn = get_connection()
    try:
        conn.execute("DELETE FROM visual_frames WHERE session_id = ?;", (session_id,))
        conn.commit()
    finally:
        conn.close()

    frames_session_dir = get_settings().resolved_frames_dir() / session_id
    if frames_session_dir.exists() and frames_session_dir.is_dir():
        shutil.rmtree(frames_session_dir, ignore_errors=True)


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
        pct = 30 + int(((idx + 1) / total) * 18)
        _update_progress(
            session_id,
            job_id,
            status="ingesting",
            stage="transcribing_audio",
            progress_pct=min(48, pct),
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


def _run_visual_stage(
    session_id: str,
    job_id: str,
    url: str,
    temp_session_dir: Path,
) -> tuple[bool, str | None]:
    """Run visual funnel + VLM extraction. Returns (ok, warning_message)."""
    settings = get_settings()
    if not settings.gemini_api_key.strip() and not settings.openrouter_api_key.strip():
        return False, "No vision API key configured; kept transcript only."

    _update_progress(
        session_id,
        job_id,
        status="analyzing",
        stage="extracting_frames",
        progress_pct=55,
    )

    video_dir = temp_session_dir / "video"
    candidates_dir = temp_session_dir / "candidates"
    video_path = download_video_for_frames(url, video_dir)
    candidates = extract_candidate_frames(video_path, candidates_dir)
    kept = dedupe_and_stabilize_frames(candidates, max_frames=settings.max_visual_frames)

    if not kept:
        return True, None

    _clear_session_frames(session_id)
    vision = GeminiVisionProvider()
    total = len(kept)
    saved_count = 0

    for idx, (_src_path, ts_sec, raw_frame) in enumerate(kept):
        pct = 60 + int(((idx + 1) / total) * 35)
        _update_progress(
            session_id,
            job_id,
            status="analyzing",
            stage="analyzing_frames",
            progress_pct=min(95, pct),
        )
        processed, _is_dark = classify_dark_mode_and_preprocess(raw_frame)
        frame_id = str(uuid4())
        crop_path = save_frame_crop(processed, session_id=session_id, frame_id=frame_id)

        result = asyncio.run(vision.extract_frame_content(str(crop_path)))
        frame_type = str(result.get("frame_type") or "other").lower()
        if frame_type == "talking_head":
            crop_path.unlink(missing_ok=True)
            continue

        confidence = float(result.get("confidence", 0.5))
        _save_visual_frame(
            session_id,
            {
                "id": frame_id,
                "timestamp_sec": ts_sec,
                "frame_type": frame_type,
                "extractor": result.get("extractor", "gemini_vlm"),
                "content_text": result.get("content_text", ""),
                "confidence": confidence,
                "low_confidence": confidence < 0.65,
                "crop_path": str(crop_path),
            },
        )
        saved_count += 1

    return True, None


def run_ingestion_job(session_id: str, job_id: str, url: str, platform: str) -> None:
    """Background Mode A worker: transcript first (progressive readiness), then visuals."""
    temp_session_dir = get_settings().resolved_temp_media_dir() / session_id
    transcript_saved = False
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

        if segments is None:
            _update_progress(
                session_id,
                job_id,
                status="ingesting",
                stage="downloading_audio",
                progress_pct=25,
            )
            audio_path = download_audio(url, temp_session_dir)

            _update_progress(
                session_id,
                job_id,
                status="ingesting",
                stage="chunking_audio",
                progress_pct=30,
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
        transcript_saved = True
        _update_progress(
            session_id,
            job_id,
            status="analyzing",
            stage="transcript_ready",
            progress_pct=50,
            language=detected_lang,
        )

        try:
            ok, warning = _run_visual_stage(session_id, job_id, url, temp_session_dir)
            if not ok:
                _update_progress(
                    session_id,
                    job_id,
                    status="partial",
                    stage="transcript_only_partial",
                    progress_pct=100,
                    error_message=(warning or "Visual analysis skipped.")[:400],
                    language=detected_lang,
                )
                return
        except Exception as visual_exc:
            msg = str(visual_exc).strip()
            if "no bypass performed" in msg.lower():
                friendly_msg = msg[:380]
            else:
                friendly_msg = (
                    "Video stream unavailable or restricted (no bypass performed). "
                    "Transcript is ready for Q&A and notes."
                    if any(t in msg.lower() for t in ("401", "403", "drm", "forbidden"))
                    else f"Visual analysis skipped: {msg[:340]}"
                )
            _update_progress(
                session_id,
                job_id,
                status="partial",
                stage="transcript_only_partial",
                progress_pct=100,
                error_message=friendly_msg,
                language=detected_lang,
            )
            return

        _update_progress(
            session_id,
            job_id,
            status="indexed",
            stage="completed",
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
        if transcript_saved:
            _update_progress(
                session_id,
                job_id,
                status="partial",
                stage="transcript_only_partial",
                progress_pct=100,
                error_message=f"Visual analysis skipped: {str(exc)[:340]}",
            )
        else:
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
