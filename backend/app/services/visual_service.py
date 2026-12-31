from pathlib import Path
import re
import shutil
import subprocess
import sys

import cv2
import numpy as np

from app.core.config import get_settings

_PTS_TIME_RE = re.compile(r"pts_time:([0-9]+(?:\.[0-9]+)?)")
_DURATION_RE = re.compile(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)")


def _require_ffmpeg() -> str:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise RuntimeError("ffmpeg is not installed or not found on PATH.")
    return ffmpeg_bin


_ACCESS_OR_DRM_PATTERNS = (
    "drm",
    "widevine",
    "playready",
    "401",
    "403",
    "forbidden",
    "unauthorized",
    "private video",
    "members-only",
    "members only",
    "sign in",
)


def download_video_for_frames(url: str, output_dir: Path) -> Path:
    """Download a lightweight non-DRM video stream (<=720p) with a single clean yt-dlp call."""
    output_dir.mkdir(parents=True, exist_ok=True)
    out_template = str(output_dir / "source_video.%(ext)s")

    cmd = [
        sys.executable,
        "-m",
        "yt_dlp",
        "--no-playlist",
        "--no-warnings",
        "-f",
        "bestvideo[height<=720][ext=mp4]/bestvideo[height<=480]/best[height<=480]/18",
        "-o",
        out_template,
        url,
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "").strip()
        lowered = detail.lower()
        if any(token in lowered for token in _ACCESS_OR_DRM_PATTERNS):
            raise RuntimeError(
                "Video stream unavailable or restricted (no bypass performed). "
                "Transcript is ready for Q&A and notes."
            )
        raise RuntimeError(f"yt-dlp video download failed: {detail[:260]}")

    candidates = [
        p
        for p in sorted(output_dir.glob("source_video.*"))
        if p.is_file() and not p.name.endswith((".part", ".ytdl"))
    ]
    if not candidates:
        raise RuntimeError("yt-dlp completed but no video file was created.")
    return candidates[0]


def _probe_video_duration(video_path: Path) -> float:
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
                str(video_path),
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
        [ffmpeg_bin, "-i", str(video_path)],
        capture_output=True,
        text=True,
        check=False,
    )
    match = _DURATION_RE.search(proc.stderr or "")
    if not match:
        return 0.0
    hours, minutes, seconds = match.groups()
    return int(hours) * 3600.0 + int(minutes) * 60.0 + float(seconds)


def extract_candidate_frames(
    video_path: Path,
    out_dir: Path,
    scene_threshold: float = 0.25,
    max_candidates: int = 120,
) -> list[tuple[Path, float]]:
    """Extract scene-change candidate JPEGs with exact timestamps; fallback to uniform sampling."""
    ffmpeg_bin = _require_ffmpeg()
    out_dir.mkdir(parents=True, exist_ok=True)
    pattern = str(out_dir / "cand_%04d.jpg")

    cmd = [
        ffmpeg_bin,
        "-y",
        "-hide_banner",
        "-i",
        str(video_path),
        "-vf",
        f"select='gt(scene,{scene_threshold})',showinfo",
        "-vsync",
        "vfr",
        "-frames:v",
        str(max(1, max_candidates)),
        "-q:v",
        "3",
        pattern,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    frame_files = sorted(out_dir.glob("cand_*.jpg"))
    timestamps = [float(m) for m in _PTS_TIME_RE.findall(proc.stderr or "")]

    if frame_files:
        paired: list[tuple[Path, float]] = []
        for idx, frame_path in enumerate(frame_files):
            ts = timestamps[idx] if idx < len(timestamps) else float(idx)
            paired.append((frame_path, round(ts, 3)))
        return paired

    # Fallback: uniform sampling every 30s (e.g. static slide decks)
    duration = _probe_video_duration(video_path)
    interval_sec = 30.0
    uniform_pattern = str(out_dir / "uni_%04d.jpg")
    fallback_cmd = [
        ffmpeg_bin,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(video_path),
        "-vf",
        f"fps=1/{int(interval_sec)}",
        "-frames:v",
        str(max(1, max_candidates)),
        "-q:v",
        "3",
        uniform_pattern,
    ]
    subprocess.run(fallback_cmd, capture_output=True, text=True, check=False)
    uni_files = sorted(out_dir.glob("uni_*.jpg"))
    return [
        (p, round(min(duration, idx * interval_sec) if duration > 0 else idx * interval_sec, 3))
        for idx, p in enumerate(uni_files)
    ]


def _compute_dhash(gray: np.ndarray, hash_size: int = 8) -> np.ndarray:
    resized = cv2.resize(gray, (hash_size + 1, hash_size), interpolation=cv2.INTER_AREA)
    return (resized[:, 1:] > resized[:, :-1]).flatten()


def _hamming_distance(a: np.ndarray, b: np.ndarray) -> int:
    return int(np.count_nonzero(a != b))


def dedupe_and_stabilize_frames(
    candidates: list[tuple[Path, float]],
    max_frames: int = 40,
    blur_threshold: float = 25.0,
    std_threshold: float = 12.0,
    dhash_distance_threshold: int = 6,
) -> list[tuple[Path, float, np.ndarray]]:
    """Filter blurry/blank frames, dedupe near-duplicates keeping the later frame, and cap count."""
    if not candidates:
        return []

    ordered = sorted(candidates, key=lambda item: float(item[1]))
    kept: list[tuple[Path, float, np.ndarray, np.ndarray]] = []

    for frame_path, ts in ordered:
        img = cv2.imread(str(frame_path))
        if img is None or img.size == 0:
            continue

        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        if float(np.std(gray)) < std_threshold:
            continue
        if float(cv2.Laplacian(gray, cv2.CV_64F).var()) < blur_threshold:
            continue

        dhash = _compute_dhash(gray)
        if kept and _hamming_distance(kept[-1][3], dhash) <= dhash_distance_threshold:
            # Incremental writing sequence: keep the LATER frame so completed equations win.
            kept[-1] = (frame_path, float(ts), img, dhash)
        else:
            kept.append((frame_path, float(ts), img, dhash))

    if max_frames > 0 and len(kept) > max_frames:
        indices = np.linspace(0, len(kept) - 1, num=max_frames, dtype=int)
        kept = [kept[int(i)] for i in indices]

    return [(path, ts, img) for path, ts, img, _ in kept]


def classify_dark_mode_and_preprocess(frame: np.ndarray) -> tuple[np.ndarray, bool]:
    """Detect dark-mode/chalkboard frames and apply gentle CLAHE contrast enhancement."""
    if frame is None or frame.size == 0:
        return frame, False

    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    is_dark = float(np.mean(gray)) < 85.0
    if not is_dark:
        return frame.copy(), False

    lab = cv2.cvtColor(frame, cv2.COLOR_BGR2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    enhanced_l = clahe.apply(l_chan)
    merged = cv2.merge((enhanced_l, a_chan, b_chan))
    enhanced_bgr = cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)
    return enhanced_bgr, True


def save_frame_crop(
    frame: np.ndarray,
    session_id: str,
    frame_id: str,
    max_width: int = 1024,
    jpeg_quality: int = 85,
) -> Path:
    """Save frame JPEG (resized to max_width) under FRAMES_DIR/<session_id>/<frame_id>.jpg."""
    target_dir = get_settings().resolved_frames_dir() / session_id
    target_dir.mkdir(parents=True, exist_ok=True)
    target_path = target_dir / f"{frame_id}.jpg"

    img = frame
    height, width = img.shape[:2]
    if width > max_width:
        scale = max_width / float(width)
        new_h = max(1, int(round(height * scale)))
        img = cv2.resize(img, (max_width, new_h), interpolation=cv2.INTER_AREA)

    ok = cv2.imwrite(str(target_path), img, [int(cv2.IMWRITE_JPEG_QUALITY), int(jpeg_quality)])
    if not ok:
        raise RuntimeError(f"Failed to save frame JPEG to {target_path}")
    return target_path
