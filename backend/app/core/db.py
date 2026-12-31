from pathlib import Path
import sqlite3

from app.core.config import get_settings

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    canonical_key TEXT NOT NULL UNIQUE,
    url TEXT NOT NULL,
    title TEXT,
    platform TEXT,
    duration_sec REAL,
    ingestion_mode TEXT NOT NULL DEFAULT 'offline' CHECK (ingestion_mode IN ('offline', 'live')),
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'ingesting', 'analyzing', 'indexed', 'partial', 'failed')),
    language TEXT NOT NULL DEFAULT 'en',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    job_type TEXT NOT NULL CHECK (job_type IN ('ingest', 'visual', 'pdf', 'analyze')),
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'ingesting', 'analyzing', 'indexed', 'partial', 'failed')),
    progress_pct INTEGER NOT NULL DEFAULT 0,
    stage TEXT,
    error_message TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS transcript_segments (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    start_sec REAL NOT NULL,
    end_sec REAL NOT NULL,
    text TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('captions', 'caption_manual', 'caption_auto', 'groq_whisper', 'faster_whisper')),
    confidence REAL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS visual_frames (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    timestamp_sec REAL NOT NULL,
    frame_type TEXT NOT NULL CHECK (frame_type IN ('slide', 'handwritten', 'math', 'diagram', 'code', 'storyboard', 'other')),
    extractor TEXT NOT NULL CHECK (extractor IN ('paddleocr', 'gemini_vlm', 'openrouter_vlm')),
    content_text TEXT,
    confidence REAL,
    low_confidence INTEGER NOT NULL DEFAULT 0 CHECK (low_confidence IN (0, 1)),
    crop_path TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    intent TEXT NOT NULL CHECK (intent IN ('qa_grounded', 'practice_tutor')),
    content TEXT NOT NULL,
    citations_json TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS generated_pdfs (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    language TEXT NOT NULL CHECK (language IN ('en', 'bn', 'hi')),
    include_practice INTEGER NOT NULL DEFAULT 0 CHECK (include_practice IN (0, 1)),
    file_path TEXT,
    page_count INTEGER,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'rendering', 'ready', 'failed')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);
"""


def get_connection(db_path: str | Path | None = None) -> sqlite3.Connection:
    target = Path(db_path) if db_path is not None else get_settings().resolved_db_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def init_db(db_path: str | Path | None = None) -> None:
    conn = get_connection(db_path)
    try:
        conn.executescript(SCHEMA_SQL)
        conn.commit()
    finally:
        conn.close()
