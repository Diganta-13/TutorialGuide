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
| **Phase 1: Skeleton & Auth** | Canonical URL deduplication, `/api/v1/sessions` CRUD (`items` contract), `/api/v1/jobs/{job_id}`, TTL temp cleaner (PR #2 `b1720c6`, 17/17 pytest passed). | `all_frames` universal video detector, SPA & ad filter, tab-scoped Side Panel state, consent modal, settings & session shell (PR #1 `955d609`). | Done (Live Chrome + FastAPI E2E verified on `dev`) |
| **Phase 2: Mode A Offline Ingestion (Audio/Text)** | Mode A offline ingestion (`youtube-transcript-api` v1.x + caption sanity check, `yt-dlp`+`ffmpeg` 10-min overlapping audio chunker, Groq Whisper STT with 429 retry, `LOGIN_REQUIRED` handling, background worker, `/transcript` endpoint; PR #5 `1aa2a4c`, 24/24 pytest passed). | Live job polling, stage progress bar, `Chat Ready` badge, cached re-click & `Re-analyze` UX, `403 LOGIN_REQUIRED` Mode B fallback UX, session detail view (PR #4 `ae5a912`, zero `innerHTML`). | Done (Live Chrome + FastAPI E2E verified on `dev` with 25:43 Bangla lecture + cache hit) |
| **Phase 3: Visual Funnel & Frame Router** | 3-layer visual funnel (`yt-dlp` updated + clean `--no-playlist` non-DRM selector, `ffmpeg` scene-change extraction, OpenCV dedup/stabilizer + dark-mode CLAHE), Gemini 3.5 Flash-Lite Vision REST provider with 429 retry + OpenRouter fallback, graceful `partial` degradation, `GET /api/v1/sessions/{id}/frames` & `/image`, temp cleanup (PR #7 `1e54343`, 31/31 pytest passed). | Visual summary counts strip, `partial` fallback notice, visual stage labels, collapsible `#visual-preview-section` with filter pills, low-confidence warnings, authenticated blob thumbnails, zero `innerHTML` (PR #8 `ddfdfd0` + `app.js` integration alignment). | Done (Live Chrome + FastAPI E2E verified on `dev`: `aircAruvnKk` 5/5 LaTeX/diagram frames + `s2st_g8KrzY` Fourier Series 19/19 handwritten whiteboard frames) |
| **Phase 4: Dual-Mode Chat & Hybrid RAG** | ChromaDB (BGE-M3) + BM25 hybrid retriever, 6–10 turn memory + follow-up query rewriter, `qa_grounded` strict `[MM:SS]` citations, `practice_tutor` cross-subject generator + SymPy verification, `POST /api/v1/sessions/{session_id}/chat`. | Tab-scoped chat UI, **DOMPurify** sanitization, clickable `[MM:SS]` seek handler into video/iframe player, `qa_grounded` / `practice_tutor` mode & Hints-first/Full Solution toggle. **Gate:** Follow-up Q&A cites accurate timestamps that seek player; practice problem verifies with SymPy. | Pending |
| **Phase 5: Multilingual PDF Engine** | Chapter Map-Reduce summarizer, Playwright headless Chromium + KaTeX template, bundled Noto Sans / Bengali / Devanagari fonts (`যুক্তাক্ষর` check), low-confidence badges with cropped screenshots, optional Practice Set appendix, PDF endpoints. | PDF export dialog (`EN` / `BN` / `HI`, include practice set toggle, count selector), render polling & download trigger. **Gate:** Generated EN/BN/HI PDFs render KaTeX + selectable Bangla conjuncts + low-confidence frame crops. | Pending |
| **Phase 6: Mode B Live Capture & Final Polish** | `POST /api/v1/sessions/{session_id}/chunks` ingestion for `video.currentTime`-anchored live audio/frames, end-to-end resilience hardening, offline viva cache test pass, full pytest run. | `chrome.tabCapture` + Offscreen Document (`AudioContext` unmute passthrough), login-required (`403`) prompt switching to Mode B live capture, final UI polish & demo prep. **Gate:** Private non-DRM player falls back cleanly to Mode B and produces grounded Q&A + PDF. | Pending |
