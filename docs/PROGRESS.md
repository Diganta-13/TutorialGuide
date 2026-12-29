# TutorialGuide Progress Tracker

## Branching Workflow (ClassLens-Style)

- **`main`:** Stable branch. Merged **only** after a Phase E2E gate passes.
- **`dev`:** Integration branch created after Phase 0 review.
- **Feature branches:** 2 feature branches per phase (one Backend, one Extension/UI), merged into `dev` via PR.
- **Ownership rule:** Only **Diganta** edits `docs/PROGRESS.md` to prevent merge conflicts.

---

## Phase Roadmap

| Phase | Backend (Diganta) | Extension / UI (Teammate) | Phase Status |
|---|---|---|---|
| **Phase 0: Foundation & Contracts** | Repo scaffold, `.gitignore`, `requirements.txt`, `.env.example`, docs, runnable FastAPI/SQLite WAL skeleton, provider interfaces, token auth. | MV3 Side Panel health-check shell; review API contracts & UI wireframe. **Gate:** Docs approved, pytest passes, `/health` & auth smoke-tested. | Done |
| **Phase 1: Skeleton & Auth** | FastAPI app factory, `pydantic-settings` config, `X-TG-Client-Token` middleware, strict CORS, SQLite WAL schema, `GET /health`, `GET /api/v1/sessions`, pytest smoke test. | MV3 manifest (`all_frames: true`, side panel), background service worker, token/base-URL config, tab-scoped Side Panel shell, health indicator. **Gate:** Extension connects to `/health` & lists sessions with valid token; invalid token returns `401`. | Pending |
| **Phase 2: Mode A Offline Ingestion (Audio/Text)** | Canonical key normalizer & cache, persistent job queue (`queued -> ingesting -> analyzing -> indexed \| partial \| failed`), `youtube-transcript-api`, `yt-dlp` audio chunks + Groq/Faster-Whisper fallback, `POST /api/v1/sessions/analyze`, `GET /api/v1/jobs/{job_id}`. | Content script (SPA URL observer, YouTube ad filter, iframe detection), consent modal, **Analyze Full Video** trigger, live job polling UI, progressive chat-ready badge. **Gate:** Paused YouTube video indexes captions/audio in ~15–30s; cached re-click returns `200`. | Pending |
| **Phase 3: Visual Funnel & Frame Router** | `yt-dlp` 480p/720p + `ffmpeg` scene keyframes, YouTube storyboard fallback, OpenCV pHash/SSIM + motion-settling filter, Frame Router (skip talking head, PaddleOCR for slides, Gemini/OpenRouter VLM chain), temp media TTL cleanup, rate limiter. | Display extracted visual summary count & low-confidence badge preview in Side Panel session status; handle `partial` fallback notice cleanly. **Gate:** Lecture video yields ~40–80 unique frames/hr with OCR/VLM text stored & temp media deleted. | Pending |
| **Phase 4: Dual-Mode Chat & Hybrid RAG** | ChromaDB (BGE-M3) + BM25 hybrid retriever, 6–10 turn memory + follow-up query rewriter, `qa_grounded` strict `[MM:SS]` citations, `practice_tutor` cross-subject generator + SymPy verification, `POST /api/v1/sessions/{session_id}/chat`. | Tab-scoped chat UI, **DOMPurify** sanitization, clickable `[MM:SS]` seek handler into video/iframe player, `qa_grounded` / `practice_tutor` mode & Hints-first/Full Solution toggle. **Gate:** Follow-up Q&A cites accurate timestamps that seek player; practice problem verifies with SymPy. | Pending |
| **Phase 5: Multilingual PDF Engine** | Chapter Map-Reduce summarizer, Playwright headless Chromium + KaTeX template, bundled Noto Sans / Bengali / Devanagari fonts (`যুক্তাক্ষর` check), low-confidence badges with cropped screenshots, optional Practice Set appendix, PDF endpoints. | PDF export dialog (`EN` / `BN` / `HI`, include practice set toggle, count selector), render polling & download trigger. **Gate:** Generated EN/BN/HI PDFs render KaTeX + selectable Bangla conjuncts + low-confidence frame crops. | Pending |
| **Phase 6: Mode B Live Capture & Final Polish** | `POST /api/v1/sessions/{session_id}/chunks` ingestion for `video.currentTime`-anchored live audio/frames, end-to-end resilience hardening, offline viva cache test pass, full pytest run. | `chrome.tabCapture` + Offscreen Document (`AudioContext` unmute passthrough), login-required (`403`) prompt switching to Mode B live capture, final UI polish & demo prep. **Gate:** Private non-DRM player falls back cleanly to Mode B and produces grounded Q&A + PDF. | Pending |
