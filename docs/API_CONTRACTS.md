# TutorialGuide API Contracts

Shared contract for parallel Backend and Extension development.

## 1. Authentication & Security

- **Header required on all `/api/v1/*` routes:**
  ```http
  X-TG-Client-Token: <TG_CLIENT_TOKEN>
  ```
- `GET /health` is unauthenticated.
- **CORS:** Strict allowlist matching configured `chrome-extension://<EXTENSION_ID>` origin(s) and localhost dev origin only.
- **Errors:** Standard JSON envelope:
  ```json
  {
    "error": {
      "code": "INVALID_TOKEN",
      "message": "Missing or invalid X-TG-Client-Token header.",
      "details": null
    }
  }
  ```

---

## 2. SQLite WAL Schema

WAL mode enabled at startup (`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;`).

| Table | Purpose | Key Columns |
|---|---|---|
| `sessions` | Cached video sessions | `id` (PK, UUID), `canonical_key` (UNIQUE), `url`, `title`, `platform`, `duration_sec`, `ingestion_mode` (`offline`\|`live`), `status` (`queued`\|`ingesting`\|`analyzing`\|`indexed`\|`partial`\|`failed`), `language`, `created_at`, `updated_at` |
| `jobs` | Persistent job queue & progress | `id` (PK, UUID), `session_id` (FK), `job_type` (`ingest`\|`visual`\|`pdf`), `status`, `progress_pct`, `stage`, `error_message`, `attempts`, `created_at`, `updated_at` |
| `transcript_segments` | Time-anchored transcript chunks | `id` (PK, UUID), `session_id` (FK), `start_sec`, `end_sec`, `text`, `source` (`captions`\|`groq_whisper`\|`faster_whisper`), `confidence`, `created_at` |
| `visual_frames` | Extracted slide/board/code frames | `id` (PK, UUID), `session_id` (FK), `timestamp_sec`, `frame_type` (`slide`\|`handwritten`\|`diagram`\|`code`\|`storyboard`), `extractor` (`paddleocr`\|`gemini_vlm`\|`openrouter_vlm`), `content_text`, `confidence`, `low_confidence` (BOOL), `crop_path`, `created_at` |
| `chat_messages` | Session conversation history | `id` (PK, UUID), `session_id` (FK), `role` (`user`\|`assistant`), `intent` (`qa_grounded`\|`practice_tutor`), `content`, `citations_json`, `created_at` |
| `generated_pdfs` | Rendered multilingual PDF artifacts | `id` (PK, UUID), `session_id` (FK), `language` (`en`\|`bn`\|`hi`), `include_practice` (BOOL), `file_path`, `page_count`, `status` (`queued`\|`rendering`\|`ready`\|`failed`), `created_at` |

---

## 3. REST Endpoints

### `GET /health`
Unauthenticated liveness check.

**Response `200 OK`:**
```json
{
  "status": "ok",
  "version": "0.1.0",
  "db": "ok",
  "ffmpeg": true
}
```

---

### `POST /api/v1/sessions/analyze`
Start (or return cached) analysis session for a video URL.

**Request:**
```json
{
  "url": "https://www.youtube.com/watch?v=VIDEO_ID",
  "title": "Optional Page Title",
  "duration_sec": 3720,
  "language": "en",
  "mode": "auto",
  "force_reanalyze": false
}
```
- `mode`: `"auto"` | `"offline"` | `"live"`

**Response `202 Accepted` (new job) or `200 OK` (cached session):**
```json
{
  "session_id": "uuid",
  "canonical_key": "yt:VIDEO_ID",
  "cached": false,
  "ingestion_mode": "offline",
  "status": "queued",
  "job_id": "uuid",
  "poll_url": "/api/v1/jobs/uuid"
}
```
- Returns `403` with `code: "LOGIN_REQUIRED"` if Mode A encounters 401/403 so the extension can offer Mode B live capture.

---

### `GET /api/v1/sessions`
List cached/active sessions (newest first).

**Query params:** `limit` (default `20`), `offset` (default `0`).

**Response `200 OK`:**
```json
{
  "items": [
    {
      "session_id": "uuid",
      "canonical_key": "yt:VIDEO_ID",
      "title": "Lecture 1 - Calculus",
      "duration_sec": 3720,
      "status": "indexed",
      "ingestion_mode": "offline",
      "chat_ready": true,
      "updated_at": "2026-12-29T16:35:00Z"
    }
  ],
  "total": 1
}
```

---

### `GET /api/v1/sessions/{session_id}`
Fetch full session detail and counts.

**Response `200 OK`:**
```json
{
  "session_id": "uuid",
  "canonical_key": "yt:VIDEO_ID",
  "url": "https://www.youtube.com/watch?v=VIDEO_ID",
  "title": "Lecture 1 - Calculus",
  "platform": "youtube",
  "duration_sec": 3720,
  "ingestion_mode": "offline",
  "status": "indexed",
  "chat_ready": true,
  "transcript_segment_count": 412,
  "visual_frame_count": 58,
  "pdfs": [
    { "pdf_id": "uuid", "language": "bn", "status": "ready" }
  ],
  "created_at": "2026-12-29T16:30:00Z",
  "updated_at": "2026-12-29T16:35:00Z"
}
```

---

### `DELETE /api/v1/sessions/{session_id}`
Delete session, SQLite child records, ChromaDB vectors, and generated PDF/temp files.

**Response `200 OK`:**
```json
{
  "deleted": true,
  "session_id": "uuid"
}
```

---

### `GET /api/v1/jobs/{job_id}`
Poll job status and progressive readiness.

**Response `200 OK`:**
```json
{
  "job_id": "uuid",
  "session_id": "uuid",
  "job_type": "ingest",
  "status": "analyzing",
  "stage": "visual_vlm",
  "progress_pct": 64,
  "chat_ready": true,
  "error_message": null,
  "updated_at": "2026-12-29T16:32:10Z"
}
```
- `status`: `"queued"` | `"ingesting"` | `"analyzing"` | `"indexed"` | `"partial"` | `"failed"`

---

### `POST /api/v1/sessions/{session_id}/chunks`
Mode B (live capture) endpoint to upload `video.currentTime`-anchored media chunks (`multipart/form-data`).

**Form fields:**
- `chunk_index` (int)
- `start_sec` (float)
- `end_sec` (float)
- `media_type` (`"audio"` | `"frame"`)
- `is_final` (bool, default `false`)
- `file` (binary upload)

**Response `202 Accepted`:**
```json
{
  "session_id": "uuid",
  "chunk_index": 3,
  "accepted": true,
  "status": "ingesting"
}
```

---

### `POST /api/v1/sessions/{session_id}/chat`
Dual-mode chat routed to `qa_grounded` or `practice_tutor`.

**Request:**
```json
{
  "message": "Explain the chain rule example around 12:30",
  "intent": "auto",
  "language": "en",
  "show_solution": false,
  "top_k": 6
}
```
- `intent`: `"auto"` | `"qa_grounded"` | `"practice_tutor"`
- `language`: `"en"` | `"bn"` | `"hi"`
- `show_solution`: used by `practice_tutor` for hints-first (`false`) vs full solution (`true`)

**Response `200 OK`:**
```json
{
  "message_id": "uuid",
  "session_id": "uuid",
  "intent": "qa_grounded",
  "language": "en",
  "answer_markdown": "At [12:30], the instructor differentiates $f(g(x))$...",
  "citations": [
    {
      "timestamp_sec": 750,
      "label": "12:30",
      "source_type": "transcript",
      "snippet": "Now apply the chain rule to the outer function..."
    }
  ],
  "practice_items": [],
  "verification": {
    "method": "none",
    "passed": null
  }
}
```
- When `intent == "practice_tutor"`, `practice_items` contains structured problems with `prompt`, `hints[]`, `solution_markdown`, and `verification` (`sympy` or `step_check`).

---

### `POST /api/v1/sessions/{session_id}/pdf`
Enqueue multilingual PDF generation (Chapter Map-Reduce + Playwright KaTeX).

**Request:**
```json
{
  "language": "bn",
  "include_practice": true,
  "practice_count": 5
}
```

**Response `202 Accepted`:**
```json
{
  "pdf_id": "uuid",
  "session_id": "uuid",
  "job_id": "uuid",
  "language": "bn",
  "status": "queued"
}
```

---

### `GET /api/v1/sessions/{session_id}/pdf/{pdf_id}`
Download generated PDF binary or check status.

**Response `200 OK` (when ready):**
- `Content-Type: application/pdf`
- `Content-Disposition: attachment; filename="tutorial-guide-<session_id>-<lang>.pdf"`

**Response `202 Accepted` (still rendering):**
```json
{
  "pdf_id": "uuid",
  "status": "rendering"
}
```
