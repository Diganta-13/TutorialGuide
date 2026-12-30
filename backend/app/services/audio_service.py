from pathlib import Path
import re
import shutil
import subprocess
import sys
from typing import Any

_LOGIN_ERROR_PATTERNS = (
    "private video",
    "members-only",
    "members only",
    "sign in to confirm",
    "confirm your age",
    "login required",
    "http error 401",
    "http error 403",
    "401 unauthorized",
    "403 forbidden",
    "authentication required",
    "this video is only available to music premium",
)

_DURATION_RE = re.compile(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)")


class LoginRequiredError(Exception):
    """Raised when a video stream is private, members-only, age-gated, or returns 401/403."""


def _is_login_required_message(text: str) -> bool:
    lowered = (text or "").lower()
    return any(pattern in lowered for pattern in _LOGIN_ERROR_PATTERNS)


def _require_ffmpeg() -> str:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise RuntimeError("ffmpeg is not installed or not found on PATH.")
    return ffmpeg_bin


def download_audio(url: str, output_dir: Path) -> Path:
    """Download low-bitrate audio for URL into output_dir using yt-dlp."""
    _require_ffmpeg()
    output_dir.mkdir(parents=True, exist_ok=True)
    out_template = str(output_dir / "source_audio.%(ext)s")

    cmd = [
        sys.executable,
        "-m",
        "yt_dlp",
        "--no-playlist",
        "--no-warnings",
        "-f",
        "bestaudio[abr<=64]/bestaudio",
        "-o",
        out_template,
        url,
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, check=False)
    combined_err = f"{result.stderr}\n{result.stdout}"

    if result.returncode != 0:
        if _is_login_required_message(combined_err):
            raise LoginRequiredError(
                f"LOGIN_REQUIRED: Unable to access audio stream ({result.stderr.strip()[:240]})"
            )
        raise RuntimeError(f"yt-dlp audio download failed: {result.stderr.strip()[:300]}")

    candidates = [
        p
        for p in sorted(output_dir.glob("source_audio.*"))
        if p.is_file() and not p.name.endswith(".part")
    ]
    if not candidates:
        raise RuntimeError("yt-dlp completed but no audio file was created.")
    return candidates[0]


def probe_audio_duration(audio_path: Path) -> float:
    """Probe audio duration in seconds using ffprobe with ffmpeg fallback."""
    ffprobe_bin = shutil.which("ffprobe")
    if ffprobe_bin:
        proc = subprocess.run(
            [
                ffprobe_bin,
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(audio_path),
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode == 0:
            try:
                return max(0.0, float(proc.stdout.strip()))
            except ValueError:
                pass

    ffmpeg_bin = _require_ffmpeg()
    proc = subprocess.run(
        [ffmpeg_bin, "-i", str(audio_path)],
        capture_output=True,
        text=True,
        check=False,
    )
    match = _DURATION_RE.search(proc.stderr or "")
    if not match:
        raise RuntimeError(f"Could not determine audio duration for {audio_path}")
    hours, minutes, seconds = match.groups()
    return int(hours) * 3600.0 + int(minutes) * 60.0 + float(seconds)


def split_audio_chunks(
    audio_path: Path,
    chunk_dir: Path,
    chunk_sec: int = 600,
    overlap_sec: int = 5,
) -> list[tuple[Path, float]]:
    """Split audio into overlapping mono 16kHz 48kbps MP3 chunks."""
    ffmpeg_bin = _require_ffmpeg()
    chunk_dir.mkdir(parents=True, exist_ok=True)
    duration = probe_audio_duration(audio_path)

    step_sec = max(1, chunk_sec - max(0, overlap_sec))
    offsets: list[float] = []
    if duration <= chunk_sec or duration == 0.0:
        offsets.append(0.0)
    else:
        cursor = 0.0
        while cursor < duration:
            offsets.append(round(cursor, 3))
            if cursor + chunk_sec >= duration:
                break
            cursor += step_sec

    chunks: list[tuple[Path, float]] = []
    for idx, start_offset in enumerate(offsets):
        chunk_path = chunk_dir / f"chunk_{idx:03d}.mp3"
        cmd = [
            ffmpeg_bin,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            str(start_offset),
            "-t",
            str(chunk_sec),
            "-i",
            str(audio_path),
            "-ac",
            "1",
            "-ar",
            "16000",
            "-b:a",
            "48k",
            str(chunk_path),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if proc.returncode != 0 or not chunk_path.is_file():
            raise RuntimeError(f"ffmpeg chunk split failed at {start_offset}s: {proc.stderr.strip()[:200]}")
        chunks.append((chunk_path, start_offset))

    return chunks


def _normalize_text_for_dedupe(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", "", (text or "").lower())).strip()


def dedupe_overlapping_segments(
    segments: list[dict[str, Any]],
    overlap_sec: float = 5.0,
) -> list[dict[str, Any]]:
    """Sort segments by start_sec and remove duplicate/overlapping boundary fragments."""
    if not segments:
        return []

    ordered = sorted(
        segments,
        key=lambda s: (float(s.get("start_sec", 0.0)), float(s.get("end_sec", 0.0))),
    )
    deduped: list[dict[str, Any]] = []

    for seg in ordered:
        start = float(seg.get("start_sec", 0.0))
        end = float(seg.get("end_sec", start))
        norm = _normalize_text_for_dedupe(str(seg.get("text", "")))
        if not norm:
            continue

        is_dup = False
        for prev in reversed(deduped):
            prev_start = float(prev.get("start_sec", 0.0))
            prev_end = float(prev.get("end_sec", prev_start))
            if start - prev_end > overlap_sec:
                break

            prev_norm = _normalize_text_for_dedupe(str(prev.get("text", "")))
            overlaps_time = abs(start - prev_start) <= overlap_sec and start <= prev_end + 0.5
            if overlaps_time and (norm == prev_norm or norm in prev_norm):
                is_dup = True
                break
            if overlaps_time and prev_norm and prev_norm in norm and len(norm) > len(prev_norm):
                # Prefer the more complete segment text at boundary
                prev.update(seg)
                is_dup = True
                break

        if not is_dup:
            deduped.append(dict(seg))

    return deduped
