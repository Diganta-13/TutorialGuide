# TutorialGuide

Pause any tutorial video, analyze it without watching, and receive multilingual PDF notes (`EN`/`BN`/`HI`), grounded Q&A with clickable `[MM:SS]` citations, and cross-subject practice problems with step-by-step solutions.

## Core UX: Pause & Analyze Without Watching

1. Open a tutorial video (YouTube, course portals, or embedded iframes).
2. Pause the video.
3. Click **Analyze Full Video** in the Chrome Side Panel.
4. Receive:
   - Multilingual PDF study notes (`EN`, `BN`, `HI`) with KaTeX math and selectable text.
   - Grounded Q&A chat ready in ~15-30s (progressive readiness) with clickable `[MM:SS]` jump links.
   - Video-anchored practice problems & verified solutions (Math, Physics, Science, CSE, Theory).

## 100% Free-Tier Stack

- **Backend:** FastAPI, Uvicorn, Pydantic v2, SQLite (WAL mode), ChromaDB + BM25 hybrid RAG, SymPy.
- **Ingestion:** `youtube-transcript-api`, `yt-dlp`, `ffmpeg`, OpenCV (pHash/SSIM + motion settling).
- **AI Providers (Free-Tier Fallback Chain):** Groq Whisper / Faster-Whisper (ASR), PaddleOCR (slides), free VLM APIs (Gemini / OpenRouter for handwritten math, diagrams, code), BGE-M3 embeddings.
- **PDF Engine:** Playwright headless Chromium + KaTeX + bundled Noto Sans / Bengali / Devanagari fonts.
- **Extension:** Chrome Manifest V3 Side Panel, Background Service Worker, Content Script (`all_frames: true`), Offscreen Document (`chrome.tabCapture` fallback), DOMPurify.

## Prerequisites

- **Python 3.12** (invoke explicitly with `py -3.12` on Windows)
- **FFmpeg** available on `PATH`
- **Node.js 20+** (for extension build in later phases)
- **Chromium** (installed via Playwright for PDF rendering)

### Quick Backend Env Setup (Reference)

```powershell
cd backend
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
playwright install chromium
copy .env.example .env
```

## Repository Layout

```text
TutorialGuide/
├── backend/
│   ├── app/
│   │   ├── api/          # FastAPI route handlers (/api/v1/*)
│   │   ├── core/         # Config, auth, SQLite WAL, job queue, rate limiter
│   │   ├── models/       # Pydantic schemas & DB models
│   │   ├── providers/    # Free-tier ASR, VLM, OCR, LLM, embedding adapters
│   │   └── services/     # Ingestion, frame router, RAG, intent router, PDF engine
│   ├── fonts/            # Bundled Noto TTF fonts (EN/BN/HI)
│   ├── tests/            # Pytest suite
│   ├── .env.example
│   └── requirements.txt
├── extension/
│   └── src/
│       ├── background/   # MV3 service worker, tabId state, API bridge
│       ├── content/      # SPA observer, ad filter, iframe detection, video seek
│       ├── offscreen/    # Live tabCapture + AudioContext passthrough (Mode B)
│       └── sidepanel/    # Side Panel UI, chat, consent modal, PDF export
├── docs/
│   ├── ARCHITECTURE.md
│   ├── API_CONTRACTS.md
│   └── PROGRESS.md
├── .gitattributes
├── .gitignore
└── README.md
```

## Documentation

- [ARCHITECTURE.md](docs/ARCHITECTURE.md) — System design, 2-mode ingestion, 1+ hour strategy, RAG, PDF engine, security.
- [API_CONTRACTS.md](docs/API_CONTRACTS.md) — Auth, SQLite WAL schema, REST endpoints, JSON contracts.
- [PROGRESS.md](docs/PROGRESS.md) — Branching workflow, parallel phase plan, E2E gates.
