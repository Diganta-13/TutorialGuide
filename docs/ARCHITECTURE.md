# TutorialGuide Architecture

## High-Level System Diagram

```mermaid
flowchart TD
    subgraph Ext["Chrome Extension (MV3)"]
        CS["Content Script (all_frames: true)\nSPA Observer · Ad Filter · Seek"]
        BG["Service Worker\nTab-Scoped State (tabId)"]
        SP["Side Panel UI\nDOMPurify · Consent Modal"]
        OFF["Offscreen Document (Mode B)\ntabCapture · AudioContext Passthrough"]
        CS --> BG
        SP <--> BG
        OFF --> BG
    end

    subgraph API["FastAPI Backend (/api/v1)"]
        AUTH["X-TG-Client-Token + Strict CORS"]
        QUEUE["SQLite WAL Job Queue\nqueued → ingesting → analyzing → indexed | partial | failed"]
        CACHE["Canonical Key Cache\n(Offline Viva Cache)"]
        AUTH --> CACHE --> QUEUE
    end

    subgraph Ing["2-Mode Ingestion Pipeline"]
        MA["Mode A (Default — Offline)\nCanonical URL"]
        MB["Mode B (Fallback — 401/403)\nLive Media Chunks"]
        CAP["youtube-transcript-api\n(Fast Captions)"]
        AUD["yt-dlp bestaudio[abr<=64]\n+ ffmpeg 10-min Overlap Chunks"]
        ASR["Groq Whisper /\nFaster-Whisper"]
        VID["yt-dlp 480p/720p\n+ ffmpeg Scene Keyframes"]
        SB["Fallback: YouTube Storyboards"]
        CV["OpenCV Filter\npHash/SSIM + Motion Settling"]
        FR["Frame Router\nSkip Talking Heads"]
        OCR["PaddleOCR\n(Clean Slides)"]
        VLM["Free VLM Chain\n(Math / Diagrams / Code)"]
        DEL["Delete Temp Media Immediately"]

        MA --> CAP
        MA --> VID
        CAP -->|No captions| AUD --> ASR
        VID -->|Stream fail| SB --> CV
        VID --> CV
        MB --> ASR
        MB --> CV
        CV --> FR
        FR -->|Clean slide| OCR
        FR -->|Handwritten/Diagram/Code| VLM
        OCR --> DEL
        VLM --> DEL
    end

    subgraph Store["Hybrid Index & Storage"]
        DB["SQLite WAL\n(sessions, jobs, segments, frames, chat, pdfs)"]
        CHROMA["ChromaDB (BGE-M3)"]
        BM25["BM25 Lexical Index"]
    end

    subgraph Chat["Dual-Mode Chat Intent Router"]
        IR["Intent Router\n+ 6-10 Turn Query Rewriter"]
        QA["qa_grounded\nHybrid RAG · [MM:SS] Citations"]
        PT["practice_tutor\nCross-Subject Problems · SymPy Check"]
        IR --> QA
        IR --> PT
    end

    subgraph PDF["Multilingual PDF Engine"]
        MR["Chapter Map-Reduce"]
        PW["Playwright Chromium + KaTeX\nNoto Sans / Bengali / Devanagari"]
        MR --> PW
    end

    BG -->|REST + Token| AUTH
    QUEUE --> MA
    QUEUE --> MB
    CAP --> DB
    ASR --> DB
    OCR --> DB
    VLM --> DB
    DB --> CHROMA
    DB --> BM25
    CHROMA --> QA
    BM25 --> QA
    DB --> PT
    DB --> MR
    QA --> SP
    PT --> SP
    PW --> SP
```

---

## 1. Core UX (No Watching Required)

Users do not need to watch the video first:
1. Open video page and pause.
2. Click **Analyze Full Video** in the Side Panel.
3. Receive:
   - Multilingual PDF notes (`EN`, `BN`, `HI`).
   - Grounded Q&A chat with clickable `[MM:SS]` citations that seek the player.
   - Cross-subject practice problems with hints-first or full step-by-step solutions.

---

## 2. Two-Mode Ingestion (100% Free-Tier)

### Mode A (Default — Instant Offline)
1. Extension sends canonical URL and metadata after user consent.
2. **Audio/Transcript Path:**
   - First try `youtube-transcript-api` for existing captions (fastest path).
   - If unavailable, extract audio via `yt-dlp` (`bestaudio[abr<=64]`) + `ffmpeg` into 10-minute overlapping chunks -> transcribe with Groq Whisper (fallback: local Faster-Whisper).
3. **Visual Path:**
   - Download 480p/720p stream via `yt-dlp` + extract scene-change keyframes via `ffmpeg`.
   - Apply OpenCV **pHash/SSIM deduplication** and **motion settling** (hand-occlusion filter so frames are captured after hand/body leaves the board).
   - **Frame Router:**
     - Skip talking-head / low-information frames.
     - Route clean slides/text frames to **PaddleOCR** (local, free).
     - Route handwritten math, diagrams, circuits, and code frames to **free VLM fallback chain** (Gemini -> OpenRouter).
   - **Fallback:** If `yt-dlp` video stream fails, degrade gracefully to captions + YouTube storyboards (`partial` status if degraded).
4. **Cleanup:** Delete temporary downloaded media immediately after extraction/indexing; background TTL sweep cleans stale files older than `TEMP_TTL_MINUTES` (default `30`).

### Mode B (Fallback — Live Capture)
- Used **only** for private/login-locked **non-DRM** players returning `401`/`403` in Mode A.
- Uses `chrome.tabCapture` + MV3 Offscreen Document:
  - `AudioContext` unmute passthrough so the user continues hearing audio normally.
  - Anchors captured audio/frame chunks to `video.currentTime`.
  - Streams chunks to `POST /api/v1/sessions/{session_id}/chunks`.

---

## 3. 1+ Hour Video Strategy

- **10-minute overlapping audio chunks:** Prevents memory spikes, avoids Whisper timeout/limits, and preserves sentence continuity across chunk boundaries.
- **3-layer visual funnel:** Scene-change detection -> pHash/SSIM dedup + motion settling -> Frame Router yields roughly **40–80 unique high-value frames per hour**.
- **Chapter-based Map-Reduce PDF generation:** Summarize each chapter/time-bucket independently (Map), then merge glossary, structure, and practice appendix (Reduce) to stay within free-tier LLM context limits.
- **Progressive Readiness:** Transcript/caption indexing completes first so **grounded chat is ready in ~15–30s** while visual OCR/VLM extraction continues in the background.

---

## 4. Dual-Mode Chat Intent Router

Incoming messages pass through a rolling **6–10 turn conversation memory** and follow-up query rewriter, then route to one of two modes:

- **`qa_grounded`:**
  - Hybrid retrieval combining **ChromaDB (BGE-M3 dense vectors)** + **BM25 lexical search**.
  - Strict grounding to transcript segments and extracted visual frames.
  - Inline clickable `[MM:SS]` citations; refuses/flags unsupported claims rather than hallucinating.
- **`practice_tutor`:**
  - Generates video-anchored practice problems and step-by-step solutions across subjects (Math, Physics, Science, CSE, Theory).
  - Supports **Hints-first vs Full Solution** toggle.
  - Uses **SymPy** (for symbolic math/algebra/calculus) and structured step verification where applicable.
  - Optional inclusion as a **PDF Practice Set appendix**.

---

## 5. Multilingual PDF Engine

- Renders structured HTML + **KaTeX** math via **Playwright headless Chromium**.
- Bundles local TrueType fonts in `backend/fonts/`:
  - `NotoSans-Regular.ttf`
  - `NotoSansBengali-Regular.ttf`
  - `NotoSansDevanagari-Regular.ttf`
- Guarantees proper **Bangla conjuncts (`যুক্তাক্ষর`)**, Devanagari shaping, and selectable PDF text.
- **Low-confidence visual badges:** Ambiguous VLM/OCR frames display an explicit warning badge alongside the cropped source screenshot so students can verify directly.

---

## 6. Security & Edge Cases

- **Tab-scoped Side Panel state:** Keyed by Chrome `tabId` so switching tabs never leaks another video's session or chat.
- **SPA & iframe robustness:** Content script uses a URL mutation observer for YouTube/SPA navigation, filters out YouTube ad playback states, and runs with `all_frames: true` for embedded players.
- **Canonical video key caching:** Normalized key (e.g. `yt:<video_id>` or normalized URL hash) prevents redundant re-analysis and doubles as an **offline viva/demo cache**.
- **Persistent Job Queue:** SQLite WAL-backed state machine:
  `queued -> ingesting -> analyzing -> indexed | partial | failed`
  Survives backend restarts without losing session progress.
- **Free-tier rate limiter & provider fallback chain:** Per-provider throttling, exponential backoff on `429`, and automatic failover (Groq -> Faster-Whisper; Gemini -> OpenRouter).
- **XSS protection:** All LLM Markdown/HTML output in Side Panel and PDF templates is sanitized with **DOMPurify**.
- **User consent modal:** Explicit confirmation before URL ingestion or live `tabCapture`.
- **Auth & CORS:** Shared `X-TG-Client-Token` header required on all `/api/v1/*` routes plus strict extension-origin CORS allowlist.
