import re
from typing import Any

PRIORITY_LANGUAGES = ("en", "bn", "hi")
_SOUND_TAG_RE = re.compile(r"\[[^\]]*\]|\([^\)]*\)")
_WORD_RE = re.compile(r"\w+", re.UNICODE)


def _strip_sound_tags(text: str) -> str:
    return _SOUND_TAG_RE.sub(" ", text).strip()


def _item_field(item: Any, key: str, default: Any = None) -> Any:
    if isinstance(item, dict):
        return item.get(key, default)
    return getattr(item, key, default)


def _normalize_raw_items(raw_items: Any, source: str, lang: str) -> list[dict[str, Any]]:
    if hasattr(raw_items, "to_raw_data"):
        raw_items = raw_items.to_raw_data()

    segments: list[dict[str, Any]] = []
    for item in raw_items or []:
        text = str(_item_field(item, "text", "") or "").replace("\n", " ").strip()
        if not text:
            continue
        start_sec = float(_item_field(item, "start", 0.0) or 0.0)
        duration = float(_item_field(item, "duration", 0.0) or 0.0)
        end_sec = max(start_sec, start_sec + max(0.0, duration))
        segments.append(
            {
                "start_sec": round(start_sec, 3),
                "end_sec": round(end_sec, 3),
                "text": text,
                "source": source,
                "lang": lang,
                "confidence": 0.95 if source == "caption_manual" else 0.78,
            }
        )
    return segments


def is_caption_usable(segments: list[dict[str, Any]]) -> bool:
    """Reject empty, sound-tag-only, or ultra-sparse (< 5 words/min) captions."""
    if not segments:
        return False

    cleaned_texts = [_strip_sound_tags(str(seg.get("text", ""))) for seg in segments]
    non_empty_texts = [t for t in cleaned_texts if t]
    if not non_empty_texts:
        return False

    word_count = sum(len(_WORD_RE.findall(t)) for t in non_empty_texts)
    if word_count == 0:
        return False

    start_min = min(float(seg.get("start_sec", 0.0)) for seg in segments)
    end_max = max(float(seg.get("end_sec", start_min)) for seg in segments)
    span_minutes = max((end_max - start_min) / 60.0, 0.25)

    words_per_min = word_count / span_minutes
    return words_per_min >= 5.0


def _list_transcripts(video_id: str) -> list[Any]:
    from youtube_transcript_api import YouTubeTranscriptApi

    # v1.x uses instance method `.list(video_id)`; v0.x used classmethod `.list_transcripts(video_id)`
    if hasattr(YouTubeTranscriptApi, "list_transcripts"):
        transcript_list = YouTubeTranscriptApi.list_transcripts(video_id)
    else:
        api = YouTubeTranscriptApi()
        transcript_list = api.list(video_id)

    return list(transcript_list)


def _lang_matches(code: str, target: str) -> bool:
    norm = (code or "").lower()
    return norm == target or norm.startswith(f"{target}-")


def _select_candidate_transcripts(transcripts: list[Any]) -> list[tuple[Any, str]]:
    manual = [t for t in transcripts if not bool(getattr(t, "is_generated", False))]
    auto = [t for t in transcripts if bool(getattr(t, "is_generated", False))]

    ordered: list[tuple[Any, str]] = []
    seen_ids: set[int] = set()

    def add(item: Any, source: str) -> None:
        ident = id(item)
        if ident not in seen_ids:
            seen_ids.add(ident)
            ordered.append((item, source))

    # 1. Manual captions in priority languages
    for lang in PRIORITY_LANGUAGES:
        for t in manual:
            if _lang_matches(getattr(t, "language_code", ""), lang):
                add(t, "caption_manual")

    # 2. Any other manual caption
    for t in manual:
        add(t, "caption_manual")

    # 3. Auto-generated captions in priority languages
    for lang in PRIORITY_LANGUAGES:
        for t in auto:
            if _lang_matches(getattr(t, "language_code", ""), lang):
                add(t, "caption_auto")

    return ordered


def fetch_best_captions(video_id: str) -> tuple[list[dict[str, Any]], str] | None:
    """Fetch highest-priority usable YouTube captions or return None to trigger STT fallback."""
    if not video_id:
        return None

    try:
        transcripts = _list_transcripts(video_id)
    except Exception:
        return None

    candidates = _select_candidate_transcripts(transcripts)
    for transcript, source in candidates:
        try:
            raw_items = transcript.fetch()
            lang_code = str(getattr(transcript, "language_code", "en") or "en")
            segments = _normalize_raw_items(raw_items, source=source, lang=lang_code)
            if is_caption_usable(segments):
                return segments, lang_code
        except Exception:
            continue

    return None
