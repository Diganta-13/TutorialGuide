from pathlib import Path
import shutil
import time


def cleanup_expired_temp_media(temp_dir: Path, ttl_minutes: int) -> int:
    """Delete files and subdirectories inside temp_dir older than ttl_minutes.

    Never deletes temp_dir itself. Returns the count of removed top-level items.
    """
    if not temp_dir.exists() or not temp_dir.is_dir():
        return 0

    cutoff = time.time() - (max(ttl_minutes, 0) * 60)
    removed = 0

    for entry in temp_dir.iterdir():
        try:
            mtime = entry.stat().st_mtime
            if mtime >= cutoff:
                continue
            if entry.is_dir():
                shutil.rmtree(entry)
            else:
                entry.unlink()
            removed += 1
        except FileNotFoundError:
            continue
        except OSError:
            continue

    return removed
