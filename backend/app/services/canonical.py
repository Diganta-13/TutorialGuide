import hashlib
import re
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

_YT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
_VIMEO_ID_RE = re.compile(r"(\d+)")

_YOUTUBE_HOSTS = {
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtube-nocookie.com",
    "www.youtube-nocookie.com",
}

_STRIP_PARAMS = {
    "t",
    "time",
    "start",
    "si",
    "fbclid",
    "feature",
    "pp",
    "gclid",
}


def _extract_youtube_id(host: str, path: str, query_params: list[tuple[str, str]]) -> str | None:
    parts = [p for p in path.split("/") if p]

    if host == "youtu.be" and parts:
        candidate = parts[0]
        return candidate if _YT_ID_RE.match(candidate) else None

    if host in _YOUTUBE_HOSTS:
        if parts and parts[0] in {"shorts", "embed", "live", "v"} and len(parts) >= 2:
            candidate = parts[1]
            return candidate if _YT_ID_RE.match(candidate) else None

        for key, value in query_params:
            if key == "v" and _YT_ID_RE.match(value):
                return value

    return None


def _extract_vimeo_id(host: str, path: str) -> str | None:
    if host not in {"vimeo.com", "www.vimeo.com", "player.vimeo.com"}:
        return None
    parts = [p for p in path.split("/") if p]
    for part in reversed(parts):
        if part.isdigit():
            return part
    return None


def canonicalize_url(url: str) -> tuple[str, str]:
    """Normalize a video URL into (canonical_key, platform)."""
    raw = (url or "").strip()
    if not raw:
        raise ValueError("URL must not be empty.")

    parsed = urlparse(raw)
    scheme = parsed.scheme.lower()
    if scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError("URL must use http or https scheme with a valid host.")

    host = parsed.netloc.lower()
    path = parsed.path or ""
    query_params = parse_qsl(parsed.query, keep_blank_values=False)

    yt_id = _extract_youtube_id(host, path, query_params)
    if yt_id:
        return (f"yt:{yt_id}", "youtube")

    vimeo_id = _extract_vimeo_id(host, path)
    if vimeo_id:
        return (f"vimeo:{vimeo_id}", "vimeo")

    filtered_params = [
        (k, v)
        for k, v in query_params
        if k.lower() not in _STRIP_PARAMS and not k.lower().startswith("utm_")
    ]
    filtered_params.sort()
    normalized_path = path.rstrip("/") or "/"
    normalized_url = urlunparse(
        (scheme, host, normalized_path, "", urlencode(filtered_params), "")
    )
    digest = hashlib.sha256(normalized_url.encode("utf-8")).hexdigest()[:16]
    return (f"url:{digest}", "generic")
