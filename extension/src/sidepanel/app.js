const DEFAULT_BACKEND_URL = "http://127.0.0.1:8000";
const STORAGE_KEYS = {
  CONSENT: "tg_privacy_consent",
  BACKEND_URL: "tg_backend_url",
  CLIENT_TOKEN: "tg_client_token",
};
const SESSIONS_PAGE_LIMIT = 20;
const POLL_INTERVAL_MS = 2000;
const MAX_CONSECUTIVE_POLL_FAILURES = 3;
const TERMINAL_STATUSES = new Set(["indexed", "partial", "failed"]);
const NON_TERMINAL_STATUSES = new Set(["queued", "ingesting", "analyzing"]);
const STAGE_LABELS = {
  queued: "Queued",
  init: "Initializing",
  starting: "Starting",
  captions: "Fetching Captions",
  fetching_captions: "Fetching Captions",
  transcript: "Extracting Transcript",
  audio_download: "Downloading Audio",
  audio_extract: "Extracting Audio",
  audio_chunking: "Chunking Audio",
  audio_stt: "Audio Transcription",
  asr: "Audio Transcription",
  whisper: "Audio Transcription",
  transcript_index: "Indexing Transcript",
  indexing_transcript: "Indexing Transcript",
  video_download: "Downloading Video",
  visual_download: "Downloading Video",
  keyframes: "Extracting Keyframes",
  extracting_frames: "Extracting Keyframes",
  visual_extract: "Extracting Keyframes",
  keyframe_extract: "Extracting Keyframes",
  storyboard: "Processing Storyboards",
  storyboard_fallback: "Storyboard Fallback",
  dedup: "Filtering Frames",
  visual_filter: "Filtering Frames",
  visual_dedup: "Deduplicating Slides",
  deduplicating: "Deduplicating Slides",
  frame_router: "Routing Frames",
  ocr: "Slide OCR",
  visual_ocr: "Running OCR",
  paddleocr: "Running OCR",
  visual_vlm: "Analyzing Visuals (VLM)",
  analyzing_frames: "Analyzing Formulas & Diagrams",
  vlm: "Visual VLM",
  indexing: "Indexing",
  vector_index: "Indexing Vectors",
  finalizing: "Finalizing",
  indexed: "Completed",
  complete: "Completed",
  completed: "Completed",
  transcript_only_partial: "Transcript Ready (Visuals Skipped)",
  partial: "Completed (Partial)",
  failed: "Failed",
};
const UPPERCASE_STAGE_ACRONYMS = new Set([
  "vlm",
  "ocr",
  "asr",
  "stt",
  "pdf",
  "api",
  "url",
  "id",
  "llm",
  "rag",
]);

const api = globalThis.TGApi;

// Header & Settings elements
const statusBadge = document.getElementById("status-badge");
const settingsToggleBtn = document.getElementById("settings-toggle-btn");
const settingsPanel = document.getElementById("settings-panel");
const backendUrlInput = document.getElementById("backend-url-input");
const clientTokenInput = document.getElementById("client-token-input");
const tokenVisibilityBtn = document.getElementById("token-visibility-btn");
const saveSettingsBtn = document.getElementById("save-settings-btn");
const settingsFeedback = document.getElementById("settings-feedback");

// Consent banner & modal elements
const consentBanner = document.getElementById("consent-banner");
const reviewConsentBtn = document.getElementById("review-consent-btn");
const consentModal = document.getElementById("consent-modal");
const consentBackendUrl = document.getElementById("consent-backend-url");
const consentAcceptBtn = document.getElementById("consent-accept-btn");
const consentDeclineBtn = document.getElementById("consent-decline-btn");

// Video card elements
const refreshVideoBtn = document.getElementById("refresh-video-btn");
const videoDetectedView = document.getElementById("video-detected-view");
const videoAdView = document.getElementById("video-ad-view");
const videoEmptyView = document.getElementById("video-empty-view");
const videoTitle = document.getElementById("video-title");
const videoKeyBadge = document.getElementById("video-key-badge");
const videoIframeBadge = document.getElementById("video-iframe-badge");
const videoDuration = document.getElementById("video-duration");
const videoPlayback = document.getElementById("video-playback");
const analyzeBtn = document.getElementById("analyze-btn");
const analyzeBanner = document.getElementById("analyze-banner");

// 403 LOGIN_REQUIRED (Mode B) callout elements
const loginRequiredCard = document.getElementById("login-required-card");
const loginRequiredDesc = document.getElementById("login-required-desc");
const loginRequiredNote = document.getElementById("login-required-note");
const modeBBtn = document.getElementById("mode-b-btn");
const loginRequiredDismissBtn = document.getElementById("login-required-dismiss-btn");

// Job progress panel elements
const jobProgressPanel = document.getElementById("job-progress-panel");
const jobStatusPill = document.getElementById("job-status-pill");
const jobModeBadge = document.getElementById("job-mode-badge");
const jobCachedBadge = document.getElementById("job-cached-badge");
const jobPercent = document.getElementById("job-percent");
const jobInspectedTitle = document.getElementById("job-inspected-title");
const jobStageLabel = document.getElementById("job-stage-label");
const jobUpdatedAt = document.getElementById("job-updated-at");
const jobProgressTrack = document.getElementById("job-progress-track");
const jobProgressFill = document.getElementById("job-progress-fill");
const jobChatReadyBadge = document.getElementById("job-chat-ready-badge");
const jobPreparingLabel = document.getElementById("job-preparing-label");
const jobSummaryStrip = document.getElementById("job-summary-strip");
const jobTranscriptCount = document.getElementById("job-transcript-count");
const jobVisualCount = document.getElementById("job-visual-count");
const jobPartialNotice = document.getElementById("job-partial-notice");
const jobPartialText = document.getElementById("job-partial-text");
const jobPartialDetail = document.getElementById("job-partial-detail");
const visualPreviewSection = document.getElementById("visual-preview-section");
const visualPreviewToggleBtn = document.getElementById("visual-preview-toggle-btn");
const visualLowConfBadge = document.getElementById("visual-low-conf-badge");
const visualPreviewBody = document.getElementById("visual-preview-body");
const visualFilterRow = document.getElementById("visual-filter-row");
const visualFilterAllBtn = document.getElementById("visual-filter-all");
const visualFilterLowConfBtn = document.getElementById("visual-filter-low-conf");
const visualFilterFormulasBtn = document.getElementById("visual-filter-formulas");
const visualPreviewLoading = document.getElementById("visual-preview-loading");
const visualPreviewFallback = document.getElementById("visual-preview-fallback");
const visualPreviewEmpty = document.getElementById("visual-preview-empty");
const visualFramesList = document.getElementById("visual-frames-list");
const jobErrorMsg = document.getElementById("job-error-msg");
const jobPollErrorBox = document.getElementById("job-poll-error-box");
const jobPollErrorText = document.getElementById("job-poll-error-text");
const jobRetryPollBtn = document.getElementById("job-retry-poll-btn");
const jobReanalyzeBtn = document.getElementById("job-reanalyze-btn");
const jobStopPollBtn = document.getElementById("job-stop-poll-btn");
const jobDismissBtn = document.getElementById("job-dismiss-btn");

// Saved sessions elements
const sessionsCountBadge = document.getElementById("sessions-count-badge");
const refreshSessionsBtn = document.getElementById("refresh-sessions-btn");
const sessionsTokenNotice = document.getElementById("sessions-token-notice");
const openSettingsForTokenBtn = document.getElementById("open-settings-for-token-btn");
const sessionsLoading = document.getElementById("sessions-loading");
const sessionsError = document.getElementById("sessions-error");
const sessionsEmpty = document.getElementById("sessions-empty");
const sessionsList = document.getElementById("sessions-list");

// Backend status elements
const checkBtn = document.getElementById("check-btn");
const connValue = document.getElementById("conn-value");
const dbValue = document.getElementById("db-value");
const ffmpegValue = document.getElementById("ffmpeg-value");
const errorMsg = document.getElementById("error-msg");

// State
let activeTabId = null;
let currentWindowId = null;
let currentVideoState = createEmptyVideoState();
let consentAccepted = false;
let backendUrl = DEFAULT_BACKEND_URL;
let clientToken = "";
let requestSequence = 0;
let sessionsRequestSequence = 0;
let settingsFeedbackTimer = null;
let refreshFeedbackTimer = null;
const deletingSessionIds = new Set();
/** @type {Map<number, object>} */
const tabJobStates = new Map();

function createEmptyVideoState() {
  return {
    hasVideo: false,
    isAdPlaying: false,
    pageUrl: null,
    canonicalKey: null,
    title: "",
    durationSec: null,
    currentTimeSec: null,
    paused: true,
    visibleArea: 0,
    isIframe: false,
  };
}

function createEmptyTabJobState() {
  return {
    submitting: false,
    sessionId: null,
    jobId: null,
    jobType: null,
    status: null,
    stage: null,
    progressPct: 0,
    chatReady: false,
    chatReadyRefreshed: false,
    terminalRefreshed: false,
    cached: false,
    errorMessage: null,
    updatedAt: null,
    pollError: null,
    pollFailures: 0,
    polling: false,
    pollTimerId: null,
    pollToken: 0,
    bannerTone: null,
    bannerMessage: "",
    loginRequired: false,
    loginRequiredMessage: "",
    modeBNoteVisible: false,
    ingestionMode: null,
    platform: null,
    transcriptSegmentCount: null,
    visualFrameCount: null,
    visualFrames: [],
    visualFramesLoaded: false,
    visualFramesLoading: false,
    visualFramesUnavailable: false,
    lowConfidenceCount: 0,
    visualFilter: "all",
    visualPreviewOpen: false,
    expandedFrameIds: new Set(),
    frameBlobUrls: new Map(),
    pdfs: null,
    inspectedSessionTitle: null,
    analyzePayload: null,
    canonicalKey: null,
  };
}

function normalizeBackendUrl(rawUrl) {
  const trimmed = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!trimmed) {
    return DEFAULT_BACKEND_URL;
  }
  return api ? api.normalizeBaseUrl(trimmed) : trimmed.replace(/\/+$/, "");
}

function isValidHttpUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function hasConfiguredToken() {
  return typeof clientToken === "string" && clientToken.trim().length > 0;
}

function normalizeStatus(status) {
  return typeof status === "string" ? status.trim().toLowerCase() : "";
}

function isTerminalStatus(status) {
  return TERMINAL_STATUSES.has(normalizeStatus(status));
}

function isNonTerminalStatus(status) {
  return NON_TERMINAL_STATUSES.has(normalizeStatus(status));
}

function clampProgressPct(pct, status) {
  if (typeof pct === "number" && Number.isFinite(pct)) {
    return Math.max(0, Math.min(100, Math.round(pct)));
  }
  const norm = normalizeStatus(status);
  if (norm === "indexed" || norm === "partial") {
    return 100;
  }
  return 0;
}

function formatStageLabel(stage, fallbackStatus = "") {
  const raw =
    typeof stage === "string" && stage.trim()
      ? stage.trim()
      : typeof fallbackStatus === "string" && fallbackStatus.trim()
        ? fallbackStatus.trim()
        : "queued";

  const key = raw.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(STAGE_LABELS, key)) {
    return STAGE_LABELS[key];
  }

  return raw
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase();
      if (UPPERCASE_STAGE_ACRONYMS.has(lower)) {
        return lower.toUpperCase();
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

function formatTimestamp(seconds) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
    return "--:--";
  }
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n) => String(n).padStart(2, "0");

  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

function formatUpdatedAt(isoString) {
  if (typeof isoString !== "string" || !isoString) {
    return "";
  }
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return isoString;
  }
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(parsed);
  } catch {
    return parsed.toLocaleString();
  }
}

function getSourceBadgeText(videoState) {
  const key = videoState.canonicalKey || videoState.pageUrl || "";
  if (!key) {
    return "unknown";
  }
  if (key.startsWith("yt:")) {
    return key;
  }
  try {
    return new URL(key).hostname || key;
  } catch {
    return key;
  }
}

function getStatusBadgeClass(status) {
  switch (normalizeStatus(status)) {
    case "indexed":
    case "ready":
      return "badge-ok";
    case "queued":
    case "ingesting":
    case "analyzing":
    case "processing":
    case "rendering":
      return "badge-active";
    case "partial":
      return "badge-warn";
    case "failed":
      return "badge-offline";
    default:
      return "badge-idle";
  }
}

function getProgressFillClass(status) {
  switch (normalizeStatus(status)) {
    case "indexed":
      return "is-complete";
    case "partial":
      return "is-partial";
    case "failed":
      return "is-failed";
    default:
      return "is-active";
  }
}

function formatApiErrorMessage(err, context = "request") {
  const status = err && typeof err.status === "number" ? err.status : 0;
  const code = err && typeof err.code === "string" ? err.code : "";
  const message = err && typeof err.message === "string" ? err.message : "Request failed.";

  if (status === 401 || code === "INVALID_TOKEN") {
    return "Invalid or missing X-TG-Client-Token (401). Check your token in Settings.";
  }
  if (context === "analyze" && (status === 403 || code === "LOGIN_REQUIRED")) {
    return "Login required to fetch this video offline (403 LOGIN_REQUIRED). Live capture fallback (Mode B) will handle this in a later phase.";
  }
  if (context === "session_detail" && status === 404) {
    return "Session not found (404). It may have been deleted.";
  }
  if (status === 404 || status === 501) {
    return `Endpoint not available on ${normalizeBackendUrl(backendUrl)} yet (HTTP ${status}).`;
  }
  if (status === 0 || code === "NETWORK_ERROR") {
    return `Could not reach backend at ${normalizeBackendUrl(backendUrl)} (${message}). Confirm FastAPI is running and CORS allows this extension.`;
  }
  return code ? `[${code}] ${message}` : message;
}

function setBadge(label, className) {
  statusBadge.textContent = label;
  statusBadge.className = `badge ${className}`;
}

function openSettingsAndFocusToken() {
  if (settingsPanel.classList.contains("hidden")) {
    settingsPanel.classList.remove("hidden");
    settingsToggleBtn.setAttribute("aria-expanded", "true");
  }
  clientTokenInput.focus();
}

function getTabJobState(tabId) {
  if (typeof tabId !== "number") {
    return null;
  }
  return tabJobStates.get(tabId) || null;
}

function stopPollingForTab(tabId) {
  const state = getTabJobState(tabId);
  if (!state) {
    return;
  }
  state.pollToken += 1;
  if (state.pollTimerId !== null) {
    clearTimeout(state.pollTimerId);
    state.pollTimerId = null;
  }
  state.polling = false;
}

function revokeFrameBlobUrls(jobState) {
  if (!jobState || !(jobState.frameBlobUrls instanceof Map)) {
    return;
  }
  for (const blobUrl of jobState.frameBlobUrls.values()) {
    try {
      URL.revokeObjectURL(blobUrl);
    } catch {
      // Ignore already-revoked blob URLs.
    }
  }
  jobState.frameBlobUrls.clear();
}

function stopAllPolling() {
  for (const [tabId, state] of tabJobStates.entries()) {
    stopPollingForTab(tabId);
    revokeFrameBlobUrls(state);
  }
}

function scheduleNextPoll(tabId, expectedToken) {
  const state = getTabJobState(tabId);
  if (!state || !state.polling || state.pollToken !== expectedToken) {
    return;
  }
  if (state.pollTimerId !== null) {
    clearTimeout(state.pollTimerId);
  }
  state.pollTimerId = setTimeout(() => {
    state.pollTimerId = null;
    pollJobOnce(tabId, expectedToken);
  }, POLL_INTERVAL_MS);
}

function toNonNegativeIntOrNull(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.floor(value);
}

function formatCountLabel(prefix, count, singular, plural) {
  const unit = count === 1 ? singular : plural;
  return `${prefix}: ${count} ${unit}`;
}

const EXTRACTOR_LABELS = {
  paddleocr: "PaddleOCR",
  gemini_vlm: "Gemini VLM",
  openrouter_vlm: "OpenRouter VLM",
};
const FORMULA_DIAGRAM_TYPES = new Set(["handwritten", "math", "diagram", "code"]);

function formatExtractorLabel(extractor) {
  const key = typeof extractor === "string" ? extractor.trim().toLowerCase() : "";
  if (!key) {
    return "";
  }
  if (Object.prototype.hasOwnProperty.call(EXTRACTOR_LABELS, key)) {
    return EXTRACTOR_LABELS[key];
  }
  return formatStageLabel(key);
}

function formatConfidencePercent(confidence) {
  if (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0) {
    return null;
  }
  const pct = confidence <= 1 ? confidence * 100 : confidence;
  return `${Math.max(0, Math.min(100, Math.round(pct)))}%`;
}

function resolveSafeFrameUrl(frame, baseUrl) {
  if (!frame || typeof frame !== "object") {
    return null;
  }
  const candidate =
    typeof frame.image_url === "string" && frame.image_url.trim()
      ? frame.image_url.trim()
      : typeof frame.crop_url === "string" && frame.crop_url.trim()
        ? frame.crop_url.trim()
        : typeof frame.crop_path === "string" && frame.crop_path.trim()
          ? frame.crop_path.trim()
          : "";
  if (!candidate || candidate.startsWith("//")) {
    return null;
  }
  if (candidate.startsWith("/")) {
    const root = normalizeBackendUrl(baseUrl);
    if (!isValidHttpUrl(root)) {
      return null;
    }
    try {
      const resolved = new URL(candidate, `${root}/`);
      return resolved.protocol === "http:" || resolved.protocol === "https:"
        ? resolved.toString()
        : null;
    } catch {
      return null;
    }
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function extractFramesArray(payload) {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (!payload || typeof payload !== "object") {
    return null;
  }
  if (Array.isArray(payload.visual_frames)) {
    return payload.visual_frames;
  }
  if (Array.isArray(payload.frames)) {
    return payload.frames;
  }
  if (Array.isArray(payload.items)) {
    return payload.items;
  }
  return null;
}

function normalizeVisualFrames(rawFrames) {
  if (!Array.isArray(rawFrames)) {
    return [];
  }
  return rawFrames
    .filter((item) => item && typeof item === "object")
    .map((item, idx) => ({
      id:
        typeof item.id === "string" && item.id
          ? item.id
          : typeof item.id === "number"
            ? String(item.id)
            : `frame-${idx}`,
      timestamp_sec:
        typeof item.timestamp_sec === "number" && Number.isFinite(item.timestamp_sec)
          ? item.timestamp_sec
          : null,
      frame_type:
        typeof item.frame_type === "string" && item.frame_type.trim()
          ? item.frame_type.trim().toLowerCase()
          : "slide",
      extractor: typeof item.extractor === "string" ? item.extractor.trim() : "",
      content_text: typeof item.content_text === "string" ? item.content_text : "",
      confidence:
        typeof item.confidence === "number" && Number.isFinite(item.confidence)
          ? item.confidence
          : null,
      low_confidence: Boolean(item.low_confidence),
      image_url: typeof item.image_url === "string" ? item.image_url : null,
      crop_path: typeof item.crop_path === "string" ? item.crop_path : null,
      crop_url: typeof item.crop_url === "string" ? item.crop_url : null,
    }));
}

function filterVisualFrames(frames, filterName) {
  const safeFrames = Array.isArray(frames) ? frames : [];
  if (filterName === "low_confidence") {
    return safeFrames.filter((frame) => frame.low_confidence === true);
  }
  if (filterName === "formulas_diagrams") {
    return safeFrames.filter((frame) =>
      FORMULA_DIAGRAM_TYPES.has(String(frame.frame_type || "").toLowerCase())
    );
  }
  return safeFrames;
}

function applySessionDetailMetadata(targetState, detail) {
  if (!targetState || !detail || typeof detail !== "object") {
    return;
  }
  const transcriptCount = toNonNegativeIntOrNull(detail.transcript_segment_count);
  if (transcriptCount !== null) {
    targetState.transcriptSegmentCount = transcriptCount;
  }
  const visualCount = toNonNegativeIntOrNull(detail.visual_frame_count);
  if (visualCount !== null) {
    targetState.visualFrameCount = visualCount;
  }
  const lowConfCount = toNonNegativeIntOrNull(detail.low_confidence_count);
  if (lowConfCount !== null) {
    targetState.lowConfidenceCount = lowConfCount;
  }
  const inlineFramesRaw = extractFramesArray(detail);
  if (inlineFramesRaw !== null) {
    const normalizedFrames = normalizeVisualFrames(inlineFramesRaw);
    targetState.visualFrames = normalizedFrames;
    targetState.visualFramesLoaded = true;
    targetState.visualFramesUnavailable = false;
    targetState.lowConfidenceCount = normalizedFrames.filter((f) => f.low_confidence).length;
    if (typeof targetState.visualFrameCount !== "number") {
      targetState.visualFrameCount = normalizedFrames.length;
    }
  }
  if (typeof detail.ingestion_mode === "string" && detail.ingestion_mode) {
    targetState.ingestionMode = detail.ingestion_mode;
  }
  if (typeof detail.platform === "string" && detail.platform) {
    targetState.platform = detail.platform;
  }
  if (Array.isArray(detail.pdfs)) {
    targetState.pdfs = detail.pdfs;
  }
  if (typeof detail.chat_ready === "boolean") {
    targetState.chatReady = targetState.chatReady || detail.chat_ready;
  }
  if (typeof detail.updated_at === "string" && detail.updated_at) {
    targetState.updatedAt = detail.updated_at;
  }
  if (typeof detail.error_message === "string" && detail.error_message.trim()) {
    targetState.errorMessage = detail.error_message.trim();
  }
}

async function fetchVisualFramesForTab(tabId, sessionId, expectedPollToken) {
  if (!sessionId || !hasConfiguredToken()) {
    return;
  }
  const state = getTabJobState(tabId);
  if (!state || state.pollToken !== expectedPollToken || state.visualFramesLoading) {
    return;
  }
  if (!api || typeof api.listVisualFrames !== "function") {
    state.visualFramesUnavailable = true;
    if (tabId === activeTabId) {
      renderActiveTabJobState();
    }
    return;
  }

  state.visualFramesLoading = true;
  if (tabId === activeTabId) {
    renderActiveTabJobState();
  }

  try {
    const payload = await api.listVisualFrames(backendUrl, clientToken, sessionId);
    const latest = getTabJobState(tabId);
    if (!latest || latest.pollToken !== expectedPollToken) {
      return;
    }
    const rawFrames = extractFramesArray(payload);
    if (rawFrames !== null) {
      const normalized = normalizeVisualFrames(rawFrames);
      latest.visualFrames = normalized;
      latest.visualFramesLoaded = true;
      latest.visualFramesUnavailable = false;
      latest.lowConfidenceCount = normalized.filter((f) => f.low_confidence).length;
      if (typeof latest.visualFrameCount !== "number") {
        latest.visualFrameCount = normalized.length;
      }
    } else {
      latest.visualFramesUnavailable = true;
    }
  } catch {
    const latest = getTabJobState(tabId);
    if (!latest || latest.pollToken !== expectedPollToken) {
      return;
    }
    // Gracefully treat 404/501 or unavailable frames endpoint as counts-only mode.
    latest.visualFramesUnavailable = true;
  } finally {
    const latest = getTabJobState(tabId);
    if (latest && latest.pollToken === expectedPollToken) {
      latest.visualFramesLoading = false;
      if (tabId === activeTabId) {
        renderActiveTabJobState();
      }
    }
  }
}

async function fetchAndApplySessionSummary(tabId, sessionId, expectedPollToken) {
  if (!sessionId || !hasConfiguredToken()) {
    return;
  }
  try {
    const detail = await api.getSessionDetail(backendUrl, clientToken, sessionId);
    const latest = getTabJobState(tabId);
    if (!latest || latest.pollToken !== expectedPollToken) {
      return;
    }
    applySessionDetailMetadata(latest, detail);
    if (tabId === activeTabId) {
      renderActiveTabJobState();
    }
    if (
      !latest.visualFramesLoaded &&
      !latest.visualFramesUnavailable &&
      (latest.visualFrameCount || 0) > 0
    ) {
      fetchVisualFramesForTab(tabId, sessionId, expectedPollToken);
    }
  } catch {
    // Keep job status UI intact if the optional summary fetch fails.
  }
}

async function pollJobOnce(tabId, expectedToken) {
  const state = getTabJobState(tabId);
  if (
    !state ||
    !state.polling ||
    state.pollToken !== expectedToken ||
    !state.jobId
  ) {
    return;
  }

  if (!hasConfiguredToken()) {
    stopPollingForTab(tabId);
    state.pollError = "Missing X-TG-Client-Token. Check your token in Settings.";
    if (tabId === activeTabId) {
      renderActiveTabJobState();
    }
    return;
  }

  try {
    const job = await api.getJobStatus(backendUrl, clientToken, state.jobId);
    const latest = getTabJobState(tabId);
    if (!latest || latest.pollToken !== expectedToken) {
      return;
    }

    latest.pollFailures = 0;
    latest.pollError = null;

    let shouldRefreshSessions = false;

    if (job && typeof job === "object") {
      if (typeof job.session_id === "string" && job.session_id) {
        latest.sessionId = job.session_id;
      }
      if (typeof job.job_type === "string" && job.job_type) {
        latest.jobType = job.job_type;
      }
      if (typeof job.status === "string" && job.status) {
        latest.status = normalizeStatus(job.status);
      }
      if (typeof job.stage === "string") {
        latest.stage = job.stage;
      }
      latest.progressPct = clampProgressPct(job.progress_pct, latest.status);
      latest.updatedAt = typeof job.updated_at === "string" ? job.updated_at : latest.updatedAt;
      latest.errorMessage =
        typeof job.error_message === "string" && job.error_message.trim()
          ? job.error_message.trim()
          : null;

      const nextChatReady = Boolean(job.chat_ready);
      if (nextChatReady && !latest.chatReadyRefreshed) {
        latest.chatReadyRefreshed = true;
        shouldRefreshSessions = true;
      }
      latest.chatReady = nextChatReady;
    }

    let shouldFetchSummary = false;
    let summaryToken = expectedToken;

    if (isTerminalStatus(latest.status)) {
      stopPollingForTab(tabId);
      summaryToken = latest.pollToken;
      if (latest.status === "indexed" || latest.status === "partial") {
        latest.progressPct = 100;
        if (latest.sessionId) {
          shouldFetchSummary = true;
        }
      }
      if (!latest.terminalRefreshed) {
        latest.terminalRefreshed = true;
        shouldRefreshSessions = true;
      }
    } else {
      scheduleNextPoll(tabId, expectedToken);
    }

    if (tabId === activeTabId) {
      renderActiveTabJobState();
    }

    if (shouldFetchSummary) {
      fetchAndApplySessionSummary(tabId, latest.sessionId, summaryToken);
    }

    if (shouldRefreshSessions) {
      loadSessions();
    }
  } catch (err) {
    const latest = getTabJobState(tabId);
    if (!latest || latest.pollToken !== expectedToken) {
      return;
    }

    latest.pollFailures += 1;
    if (latest.pollFailures >= MAX_CONSECUTIVE_POLL_FAILURES) {
      stopPollingForTab(tabId);
      latest.pollError = formatApiErrorMessage(err, "poll");
    } else {
      scheduleNextPoll(tabId, expectedToken);
    }

    if (tabId === activeTabId) {
      renderActiveTabJobState();
    }
  }
}

function startPollingForTab(tabId) {
  const state = getTabJobState(tabId);
  if (!state || !state.jobId) {
    return;
  }
  stopPollingForTab(tabId);
  state.polling = true;
  state.pollFailures = 0;
  state.pollError = null;
  const token = state.pollToken;

  if (tabId === activeTabId) {
    renderActiveTabJobState();
  }

  pollJobOnce(tabId, token);
}

function isSameVideoAsActiveJob(jobState) {
  if (!jobState || !currentVideoState.hasVideo) {
    return false;
  }
  if (jobState.canonicalKey && currentVideoState.canonicalKey) {
    return jobState.canonicalKey === currentVideoState.canonicalKey;
  }
  if (jobState.analyzePayload && currentVideoState.pageUrl) {
    return jobState.analyzePayload.url === currentVideoState.pageUrl;
  }
  return true;
}

function clearStaleTabStateOnVideoSwitch(tabId, nextVideoState) {
  const state = getTabJobState(tabId);
  if (!state) {
    return;
  }
  const nextKey =
    nextVideoState &&
    typeof nextVideoState.canonicalKey === "string" &&
    nextVideoState.canonicalKey
      ? nextVideoState.canonicalKey
      : null;
  const prevKey =
    typeof state.canonicalKey === "string" && state.canonicalKey
      ? state.canonicalKey
      : null;

  if (!nextKey || !prevKey || nextKey === prevKey) {
    return;
  }

  // Do not dismiss an explicitly inspected session on same-video play/pause updates.
  if (
    tabId === activeTabId &&
    state.inspectedSessionTitle &&
    currentVideoState.canonicalKey === nextKey
  ) {
    return;
  }

  stopPollingForTab(tabId);
  revokeFrameBlobUrls(state);
  tabJobStates.delete(tabId);
}

function updateAnalyzeButton() {
  const jobState = getTabJobState(activeTabId);
  const isSubmitting = Boolean(jobState && jobState.submitting);
  const isPollingSameVideo = Boolean(
    jobState && jobState.polling && isSameVideoAsActiveJob(jobState)
  );
  const canAnalyze = Boolean(
    currentVideoState.hasVideo &&
      !currentVideoState.isAdPlaying &&
      consentAccepted &&
      !isSubmitting &&
      !isPollingSameVideo
  );
  analyzeBtn.disabled = !canAnalyze;
  analyzeBtn.textContent = isSubmitting ? "Starting..." : "Analyze Full Video";
}

function createFrameCardElement(frame, jobState) {
  const li = document.createElement("li");
  li.className = frame.low_confidence ? "frame-card is-low-confidence" : "frame-card";

  const meta = document.createElement("div");
  meta.className = "frame-meta";

  const tsPill = document.createElement("span");
  tsPill.className = "frame-timestamp";
  const tsText = `[${formatTimestamp(frame.timestamp_sec)}]`;
  tsPill.textContent = tsText;
  meta.appendChild(tsPill);

  const typeBadge = document.createElement("span");
  typeBadge.className = "badge badge-subtle";
  typeBadge.textContent = frame.frame_type || "slide";
  meta.appendChild(typeBadge);

  const extractorLabel = formatExtractorLabel(frame.extractor);
  if (extractorLabel) {
    const extractorEl = document.createElement("span");
    extractorEl.className = "frame-extractor";
    extractorEl.textContent = extractorLabel;
    meta.appendChild(extractorEl);
  }

  li.appendChild(meta);

  if (frame.low_confidence) {
    const warnRow = document.createElement("div");
    warnRow.className = "frame-warn-row";

    const warnBadge = document.createElement("span");
    warnBadge.className = "badge badge-warn";
    const confPct = formatConfidencePercent(frame.confidence);
    warnBadge.textContent = confPct
      ? `Low Confidence · Verify · ${confPct}`
      : "Low Confidence · Verify";
    warnRow.appendChild(warnBadge);
    li.appendChild(warnRow);
  }

  const hasCropHint = Boolean(
    (typeof frame.image_url === "string" && frame.image_url.trim()) ||
      (typeof frame.crop_url === "string" && frame.crop_url.trim()) ||
      (typeof frame.crop_path === "string" && frame.crop_path.trim())
  );
  const safeThumbUrl = resolveSafeFrameUrl(frame, backendUrl);

  if (safeThumbUrl) {
    const thumbWrap = document.createElement("div");
    thumbWrap.className = "frame-thumb-wrap";

    const img = document.createElement("img");
    img.loading = "lazy";
    img.alt = `Visual frame at ${tsText}`;
    img.className =
      jobState.expandedFrameIds && jobState.expandedFrameIds.has(frame.id)
        ? "frame-thumb is-expanded"
        : "frame-thumb";

    const fallback = document.createElement("p");
    fallback.className = "frame-thumb-fallback hidden";
    fallback.textContent = "Screenshot preview unavailable";

    img.addEventListener("error", () => {
      img.classList.add("hidden");
      fallback.classList.remove("hidden");
    });

    img.addEventListener("click", () => {
      if (!jobState.expandedFrameIds) {
        jobState.expandedFrameIds = new Set();
      }
      if (jobState.expandedFrameIds.has(frame.id)) {
        jobState.expandedFrameIds.delete(frame.id);
        img.classList.remove("is-expanded");
      } else {
        jobState.expandedFrameIds.add(frame.id);
        img.classList.add("is-expanded");
      }
    });

    if (!(jobState.frameBlobUrls instanceof Map)) {
      jobState.frameBlobUrls = new Map();
    }
    const cachedBlobUrl = jobState.frameBlobUrls.get(safeThumbUrl);
    if (cachedBlobUrl) {
      img.src = cachedBlobUrl;
    } else if (!hasConfiguredToken()) {
      img.classList.add("hidden");
      fallback.classList.remove("hidden");
    } else {
      img.classList.add("hidden");
      const tokenForFetch = clientToken.trim();
      const expectedPollToken = jobState.pollToken;
      fetch(safeThumbUrl, {
        method: "GET",
        headers: {
          "X-TG-Client-Token": tokenForFetch,
        },
      })
        .then((res) => {
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          return res.blob();
        })
        .then((blob) => {
          if (jobState.pollToken !== expectedPollToken) {
            return;
          }
          const existing = jobState.frameBlobUrls.get(safeThumbUrl);
          if (existing) {
            img.src = existing;
            img.classList.remove("hidden");
            return;
          }
          const blobUrl = URL.createObjectURL(blob);
          jobState.frameBlobUrls.set(safeThumbUrl, blobUrl);
          img.src = blobUrl;
          img.classList.remove("hidden");
        })
        .catch(() => {
          img.classList.add("hidden");
          fallback.classList.remove("hidden");
        });
    }

    thumbWrap.appendChild(img);
    thumbWrap.appendChild(fallback);
    li.appendChild(thumbWrap);
  } else if (hasCropHint) {
    const thumbWrap = document.createElement("div");
    thumbWrap.className = "frame-thumb-wrap";

    const fallback = document.createElement("p");
    fallback.className = "frame-thumb-fallback";
    fallback.textContent = "Screenshot preview unavailable";
    thumbWrap.appendChild(fallback);
    li.appendChild(thumbWrap);
  }

  if (frame.content_text && frame.content_text.trim()) {
    const contentEl = document.createElement("pre");
    contentEl.className = "frame-content";
    contentEl.textContent = frame.content_text.trim();
    li.appendChild(contentEl);
  }

  return li;
}

function renderVisualPreview(jobState) {
  const frames = Array.isArray(jobState.visualFrames) ? jobState.visualFrames : [];
  const countFromDetail =
    typeof jobState.visualFrameCount === "number" ? jobState.visualFrameCount : 0;
  const totalCount = frames.length > 0 ? frames.length : countFromDetail;

  if (totalCount <= 0 && frames.length === 0) {
    visualPreviewSection.classList.add("hidden");
    clearElementChildren(visualFramesList);
    return;
  }

  const lowConfCount =
    frames.length > 0
      ? frames.filter((f) => f.low_confidence).length
      : Math.max(0, jobState.lowConfidenceCount || 0);

  visualPreviewToggleBtn.textContent = `Visual Frames & Formulas (${totalCount})`;
  visualPreviewToggleBtn.setAttribute("aria-expanded", String(Boolean(jobState.visualPreviewOpen)));

  if (lowConfCount > 0) {
    visualLowConfBadge.textContent = `${lowConfCount} low-confidence`;
    visualLowConfBadge.classList.remove("hidden");
  } else {
    visualLowConfBadge.textContent = "";
    visualLowConfBadge.classList.add("hidden");
  }

  visualPreviewSection.classList.remove("hidden");

  if (!jobState.visualPreviewOpen) {
    visualPreviewBody.classList.add("hidden");
    return;
  }

  visualPreviewBody.classList.remove("hidden");

  if (jobState.visualFramesLoading) {
    visualPreviewLoading.classList.remove("hidden");
    visualFilterRow.classList.add("hidden");
    visualPreviewFallback.classList.add("hidden");
    visualPreviewEmpty.classList.add("hidden");
    visualFramesList.classList.add("hidden");
    return;
  }

  visualPreviewLoading.classList.add("hidden");

  if (frames.length === 0) {
    visualFilterRow.classList.add("hidden");
    visualPreviewEmpty.classList.add("hidden");
    visualFramesList.classList.add("hidden");
    clearElementChildren(visualFramesList);
    const frameUnit = countFromDetail === 1 ? "frame" : "frames";
    visualPreviewFallback.textContent = `${countFromDetail} visual ${frameUnit} indexed. Detailed frame previews will appear automatically once the backend frames list is available.`;
    visualPreviewFallback.classList.remove("hidden");
    return;
  }

  visualPreviewFallback.classList.add("hidden");
  visualFilterRow.classList.remove("hidden");

  const activeFilter = jobState.visualFilter || "all";
  visualFilterLowConfBtn.textContent = `Low Confidence (${lowConfCount})`;

  const filterButtons = [
    [visualFilterAllBtn, "all"],
    [visualFilterLowConfBtn, "low_confidence"],
    [visualFilterFormulasBtn, "formulas_diagrams"],
  ];
  for (const [btn, key] of filterButtons) {
    const isActive = activeFilter === key;
    btn.classList.toggle("is-active", isActive);
    btn.setAttribute("aria-pressed", String(isActive));
  }

  const filtered = filterVisualFrames(frames, activeFilter);
  clearElementChildren(visualFramesList);

  if (filtered.length === 0) {
    visualFramesList.classList.add("hidden");
    visualPreviewEmpty.classList.remove("hidden");
    return;
  }

  visualPreviewEmpty.classList.add("hidden");
  for (const frame of filtered) {
    visualFramesList.appendChild(createFrameCardElement(frame, jobState));
  }
  visualFramesList.classList.remove("hidden");
}

function renderActiveTabJobState() {
  const jobState = getTabJobState(activeTabId);

  // Action banner (used for missing-token, 403 LOGIN_REQUIRED, or analyze submission errors)
  if (!jobState || !jobState.bannerMessage) {
    analyzeBanner.textContent = "";
    analyzeBanner.className = "notice notice-info hidden";
  } else {
    const toneClass =
      jobState.bannerTone === "warning"
        ? "notice-amber"
        : jobState.bannerTone === "error"
          ? "notice-error"
          : jobState.bannerTone === "success"
            ? "notice-success"
            : "notice-info";
    analyzeBanner.textContent = jobState.bannerMessage;
    analyzeBanner.className = `notice ${toneClass}`;
  }

  // Dedicated 403 LOGIN_REQUIRED (Mode B) callout card
  if (jobState && jobState.loginRequired) {
    const defaultLoginDesc =
      "Offline Mode A analysis could not access this login-protected player. Mode B Live Capture will be needed to capture audio and frames directly from the tab.";
    loginRequiredDesc.textContent = jobState.loginRequiredMessage
      ? `${defaultLoginDesc} (${jobState.loginRequiredMessage})`
      : defaultLoginDesc;

    if (jobState.modeBNoteVisible) {
      loginRequiredNote.textContent =
        "Mode B Live Capture is scheduled for Phase 6. For now, try a public or unlisted video.";
      loginRequiredNote.classList.remove("hidden");
    } else {
      loginRequiredNote.textContent = "";
      loginRequiredNote.classList.add("hidden");
    }

    loginRequiredCard.classList.remove("hidden");
  } else {
    loginRequiredNote.textContent = "";
    loginRequiredNote.classList.add("hidden");
    loginRequiredCard.classList.add("hidden");
  }

  // Job Progress Panel
  const hasJobData = Boolean(
    jobState && !jobState.loginRequired && (jobState.status || jobState.jobId || jobState.cached)
  );

  if (!hasJobData) {
    jobProgressPanel.classList.add("hidden");
    updateAnalyzeButton();
    return;
  }

  const normStatus = normalizeStatus(jobState.status) || "queued";
  const pct = clampProgressPct(jobState.progressPct, normStatus);

  jobStatusPill.textContent = normStatus.toUpperCase();
  jobStatusPill.className = `badge ${getStatusBadgeClass(normStatus)}`;

  if (jobState.ingestionMode) {
    jobModeBadge.textContent = jobState.ingestionMode;
    jobModeBadge.classList.remove("hidden");
  } else {
    jobModeBadge.classList.add("hidden");
  }

  if (jobState.cached) {
    jobCachedBadge.classList.remove("hidden");
  } else {
    jobCachedBadge.classList.add("hidden");
  }

  if (jobState.inspectedSessionTitle) {
    jobInspectedTitle.textContent = jobState.inspectedSessionTitle;
    jobInspectedTitle.classList.remove("hidden");
  } else {
    jobInspectedTitle.textContent = "";
    jobInspectedTitle.classList.add("hidden");
  }

  jobPercent.textContent = `${pct}%`;
  jobStageLabel.textContent = formatStageLabel(jobState.stage, normStatus);
  const updatedText = formatUpdatedAt(jobState.updatedAt);
  jobUpdatedAt.textContent = updatedText ? `Updated ${updatedText}` : "";

  jobProgressTrack.setAttribute("aria-valuenow", String(pct));
  jobProgressFill.style.width = `${pct}%`;
  jobProgressFill.className = `progress-fill ${getProgressFillClass(normStatus)}`;

  if (jobState.chatReady) {
    jobChatReadyBadge.classList.remove("hidden");
    jobPreparingLabel.classList.add("hidden");
  } else if (isNonTerminalStatus(normStatus)) {
    jobChatReadyBadge.classList.add("hidden");
    jobPreparingLabel.classList.remove("hidden");
  } else {
    jobChatReadyBadge.classList.add("hidden");
    jobPreparingLabel.classList.add("hidden");
  }

  const hasTranscriptCount = typeof jobState.transcriptSegmentCount === "number";
  const hasVisualCount = typeof jobState.visualFrameCount === "number";
  if (hasTranscriptCount || hasVisualCount) {
    if (hasTranscriptCount) {
      jobTranscriptCount.textContent = formatCountLabel(
        "Transcript",
        jobState.transcriptSegmentCount,
        "segment",
        "segments"
      );
      jobTranscriptCount.classList.remove("hidden");
    } else {
      jobTranscriptCount.textContent = "";
      jobTranscriptCount.classList.add("hidden");
    }

    if (hasVisualCount) {
      jobVisualCount.textContent = formatCountLabel(
        "Visuals",
        jobState.visualFrameCount,
        "frame",
        "frames"
      );
      jobVisualCount.classList.toggle("is-muted", jobState.visualFrameCount === 0);
      if (jobState.visualFrameCount === 0) {
        jobVisualCount.title = "No visual frames yet";
      } else {
        jobVisualCount.title = "";
      }
      jobVisualCount.classList.remove("hidden");
    } else {
      jobVisualCount.textContent = "";
      jobVisualCount.classList.add("hidden");
    }

    jobSummaryStrip.classList.remove("hidden");
  } else {
    jobSummaryStrip.classList.add("hidden");
    jobTranscriptCount.textContent = "";
    jobTranscriptCount.classList.add("hidden");
    jobVisualCount.textContent = "";
    jobVisualCount.classList.add("hidden");
  }

  if (normStatus === "partial") {
    jobPartialText.textContent =
      "Transcript is ready, but visual frame extraction was partially degraded (storyboard/captions fallback). Some whiteboard formulas or diagrams may be missing.";
    if (jobState.errorMessage) {
      jobPartialDetail.textContent = jobState.errorMessage;
      jobPartialDetail.classList.remove("hidden");
    } else {
      jobPartialDetail.textContent = "";
      jobPartialDetail.classList.add("hidden");
    }
    jobPartialNotice.classList.remove("hidden");
  } else {
    jobPartialDetail.textContent = "";
    jobPartialDetail.classList.add("hidden");
    jobPartialNotice.classList.add("hidden");
  }

  if (jobState.errorMessage && normStatus === "failed") {
    jobErrorMsg.textContent = jobState.errorMessage;
    jobErrorMsg.classList.remove("hidden");
  } else {
    jobErrorMsg.textContent = "";
    jobErrorMsg.classList.add("hidden");
  }

  renderVisualPreview(jobState);

  if (jobState.pollError) {
    jobPollErrorText.textContent = `Polling paused after ${MAX_CONSECUTIVE_POLL_FAILURES} failures: ${jobState.pollError}`;
    jobPollErrorBox.classList.remove("hidden");
  } else {
    jobPollErrorText.textContent = "";
    jobPollErrorBox.classList.add("hidden");
  }

  const showReanalyze = Boolean(
    (jobState.cached || isTerminalStatus(normStatus)) && !jobState.submitting
  );
  if (showReanalyze) {
    jobReanalyzeBtn.disabled = !hasConfiguredToken() || !consentAccepted || jobState.submitting;
    jobReanalyzeBtn.classList.remove("hidden");
  } else {
    jobReanalyzeBtn.classList.add("hidden");
  }

  if (jobState.polling) {
    jobStopPollBtn.classList.remove("hidden");
    jobDismissBtn.classList.add("hidden");
  } else {
    jobStopPollBtn.classList.add("hidden");
    if (!jobState.submitting) {
      jobDismissBtn.classList.remove("hidden");
    } else {
      jobDismissBtn.classList.add("hidden");
    }
  }

  jobProgressPanel.classList.remove("hidden");
  updateAnalyzeButton();
}

function renderVideoState(state) {
  currentVideoState = state && typeof state === "object" ? state : createEmptyVideoState();

  videoDetectedView.classList.add("hidden");
  videoAdView.classList.add("hidden");
  videoEmptyView.classList.add("hidden");

  if (currentVideoState.isAdPlaying && !currentVideoState.hasVideo) {
    videoAdView.classList.remove("hidden");
  } else if (currentVideoState.hasVideo) {
    const displayTitle =
      (currentVideoState.title && currentVideoState.title.trim()) ||
      currentVideoState.pageUrl ||
      "Untitled video";
    videoTitle.textContent = displayTitle;
    videoTitle.title = displayTitle;

    const badgeText = getSourceBadgeText(currentVideoState);
    videoKeyBadge.textContent = badgeText;
    videoKeyBadge.title = currentVideoState.canonicalKey || currentVideoState.pageUrl || "";

    if (currentVideoState.isIframe) {
      videoIframeBadge.classList.remove("hidden");
    } else {
      videoIframeBadge.classList.add("hidden");
    }

    videoDuration.textContent = formatTimestamp(currentVideoState.durationSec);

    const playbackLabel = currentVideoState.paused ? "Paused" : "Playing";
    const currentTimeLabel = formatTimestamp(currentVideoState.currentTimeSec);
    videoPlayback.textContent = `${playbackLabel} · ${currentTimeLabel}`;

    videoDetectedView.classList.remove("hidden");
  } else {
    videoEmptyView.classList.remove("hidden");
  }

  renderActiveTabJobState();
}

function showSettingsFeedback(text, isError = false) {
  if (settingsFeedbackTimer !== null) {
    clearTimeout(settingsFeedbackTimer);
    settingsFeedbackTimer = null;
  }
  settingsFeedback.textContent = text;
  settingsFeedback.classList.toggle("is-error", isError);
  settingsFeedback.classList.remove("hidden");

  if (!isError) {
    settingsFeedbackTimer = setTimeout(() => {
      settingsFeedback.classList.add("hidden");
      settingsFeedbackTimer = null;
    }, 2500);
  }
}

function clearSettingsFeedback() {
  if (settingsFeedbackTimer !== null) {
    clearTimeout(settingsFeedbackTimer);
    settingsFeedbackTimer = null;
  }
  settingsFeedback.textContent = "";
  settingsFeedback.classList.add("hidden");
  settingsFeedback.classList.remove("is-error");
}

function openConsentModal() {
  consentBackendUrl.textContent = backendUrl;
  consentModal.classList.remove("hidden");
  consentAcceptBtn.focus();
}

function closeConsentModal() {
  consentModal.classList.add("hidden");
}

function updateConsentUI() {
  consentBackendUrl.textContent = backendUrl;
  if (consentAccepted) {
    consentBanner.classList.add("hidden");
    closeConsentModal();
  } else {
    consentBanner.classList.remove("hidden");
  }
  renderActiveTabJobState();
}

function clearElementChildren(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

function showSessionsError(text) {
  sessionsError.textContent = text;
  sessionsError.classList.remove("hidden");
}

function clearSessionsError() {
  sessionsError.textContent = "";
  sessionsError.classList.add("hidden");
}

function createSessionItemElement(item) {
  const sessionId = typeof item.session_id === "string" ? item.session_id : "";
  const isDeleting = Boolean(sessionId && deletingSessionIds.has(sessionId));

  const li = document.createElement("li");
  li.className = sessionId ? "session-item is-clickable" : "session-item";
  if (sessionId) {
    li.setAttribute("tabindex", "0");
    li.setAttribute("role", "button");
    li.addEventListener("click", () => handleInspectSession(sessionId));
    li.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        handleInspectSession(sessionId);
      }
    });
  }

  const top = document.createElement("div");
  top.className = "session-top";

  const titleEl = document.createElement("p");
  titleEl.className = "session-title";
  const displayTitle =
    (typeof item.title === "string" && item.title.trim()) ||
    (typeof item.canonical_key === "string" && item.canonical_key) ||
    sessionId ||
    "Untitled session";
  titleEl.textContent = displayTitle;
  titleEl.title = displayTitle;

  const statusPill = document.createElement("span");
  const statusLabel = typeof item.status === "string" && item.status ? item.status : "unknown";
  statusPill.className = `badge ${getStatusBadgeClass(statusLabel)}`;
  statusPill.textContent = statusLabel;

  top.appendChild(titleEl);
  top.appendChild(statusPill);

  const meta = document.createElement("div");
  meta.className = "session-meta";

  const durationEl = document.createElement("span");
  durationEl.textContent = formatTimestamp(item.duration_sec);
  meta.appendChild(durationEl);

  if (item.chat_ready === true) {
    const chatReadyBadge = document.createElement("span");
    chatReadyBadge.className = "badge badge-ok";
    chatReadyBadge.textContent = "chat ready";
    meta.appendChild(chatReadyBadge);
  }

  const footer = document.createElement("div");
  footer.className = "session-footer";

  const updatedEl = document.createElement("span");
  updatedEl.className = "session-updated";
  const updatedText = formatUpdatedAt(item.updated_at);
  updatedEl.textContent = updatedText ? `Updated ${updatedText}` : "";

  const actions = document.createElement("div");
  actions.className = "session-actions";

  const viewBtn = document.createElement("button");
  viewBtn.type = "button";
  viewBtn.className = "btn-secondary btn-compact";
  viewBtn.disabled = !sessionId || isDeleting;
  viewBtn.textContent = "View";
  viewBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    handleInspectSession(sessionId);
  });

  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "btn-danger btn-compact";
  deleteBtn.disabled = !sessionId || isDeleting;
  deleteBtn.textContent = isDeleting ? "Deleting..." : "Delete";
  deleteBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    handleDeleteSession(sessionId, deleteBtn);
  });

  actions.appendChild(viewBtn);
  actions.appendChild(deleteBtn);

  footer.appendChild(updatedEl);
  footer.appendChild(actions);

  li.appendChild(top);
  li.appendChild(meta);
  li.appendChild(footer);
  return li;
}

function renderSessions(items, total) {
  const safeItems = Array.isArray(items) ? items : [];
  const safeTotal =
    typeof total === "number" && Number.isFinite(total) ? total : safeItems.length;
  sessionsCountBadge.textContent = String(safeTotal);

  clearElementChildren(sessionsList);

  if (safeItems.length === 0) {
    sessionsList.classList.add("hidden");
    sessionsEmpty.classList.remove("hidden");
    return;
  }

  sessionsEmpty.classList.add("hidden");
  for (const item of safeItems) {
    if (item && typeof item === "object") {
      sessionsList.appendChild(createSessionItemElement(item));
    }
  }
  sessionsList.classList.remove("hidden");
}

function showMissingTokenSessionsState() {
  sessionsLoading.classList.add("hidden");
  clearSessionsError();
  sessionsEmpty.classList.add("hidden");
  sessionsList.classList.add("hidden");
  clearElementChildren(sessionsList);
  sessionsCountBadge.textContent = "0";
  sessionsTokenNotice.classList.remove("hidden");
}

async function loadSessions() {
  if (!hasConfiguredToken()) {
    showMissingTokenSessionsState();
    return;
  }

  const seq = ++sessionsRequestSequence;
  sessionsTokenNotice.classList.add("hidden");
  clearSessionsError();
  sessionsEmpty.classList.add("hidden");
  sessionsLoading.classList.remove("hidden");
  refreshSessionsBtn.disabled = true;

  try {
    const data = await api.listSessions(backendUrl, clientToken, {
      limit: SESSIONS_PAGE_LIMIT,
      offset: 0,
    });
    if (seq !== sessionsRequestSequence) {
      return;
    }
    const items = data && Array.isArray(data.items) ? data.items : [];
    const total = data && typeof data.total === "number" ? data.total : items.length;
    renderSessions(items, total);
  } catch (err) {
    if (seq !== sessionsRequestSequence) {
      return;
    }
    sessionsList.classList.add("hidden");
    sessionsEmpty.classList.add("hidden");
    showSessionsError(formatApiErrorMessage(err, "sessions"));
  } finally {
    if (seq === sessionsRequestSequence) {
      sessionsLoading.classList.add("hidden");
      refreshSessionsBtn.disabled = false;
    }
  }
}

async function handleInspectSession(sessionId) {
  if (!sessionId || !hasConfiguredToken()) {
    return;
  }

  const targetTabId = activeTabId;
  if (typeof targetTabId !== "number") {
    return;
  }

  clearSessionsError();

  try {
    const detail = await api.getSessionDetail(backendUrl, clientToken, sessionId);
    if (!detail || typeof detail !== "object") {
      throw new Error("Empty session detail response.");
    }

    stopPollingForTab(targetTabId);
    const prevState = getTabJobState(targetTabId);
    revokeFrameBlobUrls(prevState);
    const nextPollToken = (prevState ? prevState.pollToken : 0) + 1;

    const status = normalizeStatus(detail.status) || "indexed";
    const nextState = createEmptyTabJobState();
    nextState.pollToken = nextPollToken;
    nextState.sessionId =
      typeof detail.session_id === "string" && detail.session_id
        ? detail.session_id
        : sessionId;
    nextState.canonicalKey =
      typeof detail.canonical_key === "string" && detail.canonical_key
        ? detail.canonical_key
        : null;
    nextState.status = status;
    nextState.stage =
      typeof detail.stage === "string" && detail.stage ? detail.stage : status;
    nextState.progressPct = clampProgressPct(detail.progress_pct, status);
    nextState.chatReady = Boolean(detail.chat_ready);
    nextState.ingestionMode =
      typeof detail.ingestion_mode === "string" && detail.ingestion_mode
        ? detail.ingestion_mode
        : null;
    nextState.updatedAt =
      typeof detail.updated_at === "string" ? detail.updated_at : null;
    applySessionDetailMetadata(nextState, detail);
    nextState.jobId =
      typeof detail.job_id === "string" && detail.job_id ? detail.job_id : null;
    nextState.inspectedSessionTitle =
      typeof detail.title === "string" && detail.title.trim()
        ? detail.title.trim()
        : null;
    nextState.errorMessage =
      typeof detail.error_message === "string" && detail.error_message.trim()
        ? detail.error_message.trim()
        : null;
    nextState.analyzePayload =
      typeof detail.url === "string" && detail.url
        ? {
            url: detail.url,
            title: nextState.inspectedSessionTitle,
            duration_sec:
              typeof detail.duration_sec === "number" &&
              Number.isFinite(detail.duration_sec)
                ? Math.floor(detail.duration_sec)
                : null,
            language:
              typeof detail.language === "string" && detail.language
                ? detail.language
                : "en",
            mode: "auto",
            force_reanalyze: false,
          }
        : null;
    if (isTerminalStatus(status)) {
      nextState.terminalRefreshed = true;
    }

    tabJobStates.set(targetTabId, nextState);

    if (nextState.jobId && isNonTerminalStatus(status)) {
      if (targetTabId === activeTabId) {
        renderActiveTabJobState();
      }
      startPollingForTab(targetTabId);
      if (
        !nextState.visualFramesLoaded &&
        !nextState.visualFramesUnavailable &&
        (nextState.visualFrameCount || 0) > 0
      ) {
        fetchVisualFramesForTab(targetTabId, nextState.sessionId, nextState.pollToken);
      }
      return;
    }

    if (
      !nextState.visualFramesLoaded &&
      !nextState.visualFramesUnavailable &&
      (nextState.visualFrameCount || 0) > 0
    ) {
      fetchVisualFramesForTab(targetTabId, nextState.sessionId, nextState.pollToken);
    }

    if (targetTabId === activeTabId) {
      renderActiveTabJobState();
    }
  } catch (err) {
    showSessionsError(formatApiErrorMessage(err, "session_detail"));
  }
}

async function handleDeleteSession(sessionId, buttonEl) {
  if (!sessionId || !hasConfiguredToken() || deletingSessionIds.has(sessionId)) {
    return;
  }

  deletingSessionIds.add(sessionId);
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = "Deleting...";
  }
  clearSessionsError();

  try {
    await api.deleteSession(backendUrl, clientToken, sessionId);
    deletingSessionIds.delete(sessionId);

    for (const [tabId, jobState] of Array.from(tabJobStates.entries())) {
      if (jobState && jobState.sessionId === sessionId) {
        stopPollingForTab(tabId);
        revokeFrameBlobUrls(jobState);
        tabJobStates.delete(tabId);
        if (tabId === activeTabId) {
          renderActiveTabJobState();
        }
      }
    }

    await loadSessions();
  } catch (err) {
    deletingSessionIds.delete(sessionId);
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = "Delete";
    }
    showSessionsError(`Delete failed: ${formatApiErrorMessage(err, "delete")}`);
  }
}

async function startAnalyzeForTab(targetTabId, { forceReanalyze = false } = {}) {
  if (typeof targetTabId !== "number") {
    return;
  }

  const prevState = getTabJobState(targetTabId);

  if (!consentAccepted) {
    return;
  }

  if (!hasConfiguredToken()) {
    stopPollingForTab(targetTabId);
    const nextState = prevState || createEmptyTabJobState();
    nextState.submitting = false;
    nextState.bannerTone = "warning";
    nextState.bannerMessage = "Set X-TG-Client-Token in Settings before analyzing videos.";
    tabJobStates.set(targetTabId, nextState);
    if (targetTabId === activeTabId) {
      renderActiveTabJobState();
    }
    openSettingsAndFocusToken();
    return;
  }

  let payload = null;
  let canonicalKey = null;

  if (forceReanalyze && prevState && prevState.analyzePayload) {
    payload = { ...prevState.analyzePayload, force_reanalyze: true };
    canonicalKey = prevState.canonicalKey;
  } else {
    if (!currentVideoState.hasVideo || currentVideoState.isAdPlaying) {
      return;
    }
    const videoUrl = currentVideoState.pageUrl;
    if (!videoUrl) {
      stopPollingForTab(targetTabId);
      const errState = createEmptyTabJobState();
      errState.bannerTone = "error";
      errState.bannerMessage = "Cannot analyze: detected video has no page URL.";
      tabJobStates.set(targetTabId, errState);
      if (targetTabId === activeTabId) {
        renderActiveTabJobState();
      }
      return;
    }
    payload = {
      url: videoUrl,
      title:
        currentVideoState.title && currentVideoState.title.trim()
          ? currentVideoState.title.trim()
          : null,
      duration_sec:
        typeof currentVideoState.durationSec === "number" &&
        Number.isFinite(currentVideoState.durationSec)
          ? Math.floor(currentVideoState.durationSec)
          : null,
      language: "en",
      mode: "auto",
      force_reanalyze: Boolean(forceReanalyze),
    };
    canonicalKey = currentVideoState.canonicalKey || videoUrl;
  }

  // Cancel any prior poll loop for this tab before starting a new analyze request.
  stopPollingForTab(targetTabId);
  revokeFrameBlobUrls(prevState);
  const nextPollToken = (prevState ? prevState.pollToken : 0) + 1;

  const jobState = createEmptyTabJobState();
  jobState.submitting = true;
  jobState.status = "queued";
  jobState.stage = "queued";
  jobState.pollToken = nextPollToken;
  jobState.analyzePayload = payload;
  jobState.canonicalKey = canonicalKey;
  jobState.bannerTone = "info";
  jobState.bannerMessage = forceReanalyze
    ? "Starting fresh re-analysis..."
    : "Submitting video for analysis...";
  tabJobStates.set(targetTabId, jobState);

  if (targetTabId === activeTabId) {
    renderActiveTabJobState();
  }

  try {
    const result = await api.analyzeSession(backendUrl, clientToken, payload);
    const current = getTabJobState(targetTabId);
    if (!current || current.pollToken !== nextPollToken) {
      return;
    }

    current.submitting = false;
    current.bannerTone = null;
    current.bannerMessage = "";
    current.sessionId =
      result && typeof result.session_id === "string" ? result.session_id : null;
    current.jobId =
      result && typeof result.job_id === "string" ? result.job_id : null;
    current.status =
      result && typeof result.status === "string"
        ? normalizeStatus(result.status)
        : "queued";
    current.cached = Boolean(result && result.cached);
    current.ingestionMode =
      result && typeof result.ingestion_mode === "string" && result.ingestion_mode
        ? result.ingestion_mode
        : null;
    current.canonicalKey =
      (result && typeof result.canonical_key === "string" && result.canonical_key) ||
      current.canonicalKey;
    current.stage = current.status;

    if (current.cached && (current.status === "indexed" || current.status === "partial")) {
      current.progressPct = 100;
      current.chatReady = true;
      current.chatReadyRefreshed = true;
      current.terminalRefreshed = true;
      current.polling = false;
      if (targetTabId === activeTabId) {
        renderActiveTabJobState();
      }
      if (current.sessionId) {
        fetchAndApplySessionSummary(targetTabId, current.sessionId, current.pollToken);
      }
      await loadSessions();
      return;
    }

    if (current.cached && current.status === "failed") {
      current.progressPct = clampProgressPct(null, "failed");
      current.chatReady = false;
      current.terminalRefreshed = true;
      current.polling = false;
      if (targetTabId === activeTabId) {
        renderActiveTabJobState();
      }
      await loadSessions();
      return;
    }

    if (current.jobId && isNonTerminalStatus(current.status)) {
      if (targetTabId === activeTabId) {
        renderActiveTabJobState();
      }
      startPollingForTab(targetTabId);
      if (current.cached) {
        loadSessions();
      }
      return;
    }

    if (isTerminalStatus(current.status)) {
      current.progressPct = clampProgressPct(null, current.status);
      current.chatReady = current.status === "indexed" || current.status === "partial";
      current.terminalRefreshed = true;
    }

    if (targetTabId === activeTabId) {
      renderActiveTabJobState();
    }
    if (
      (current.status === "indexed" || current.status === "partial") &&
      current.sessionId
    ) {
      fetchAndApplySessionSummary(targetTabId, current.sessionId, current.pollToken);
    }
    await loadSessions();
  } catch (err) {
    const current = getTabJobState(targetTabId);
    if (!current || current.pollToken !== nextPollToken) {
      return;
    }
    current.submitting = false;
    current.status = null;
    current.stage = null;
    current.jobId = null;

    const isLoginRequired =
      Boolean(err) &&
      ((err.status === 403 && err.code === "LOGIN_REQUIRED") ||
        err.code === "LOGIN_REQUIRED");

    if (isLoginRequired) {
      current.bannerTone = null;
      current.bannerMessage = "";
      current.loginRequired = true;
      current.loginRequiredMessage =
        typeof err.message === "string" && err.message.trim()
          ? err.message.trim()
          : "";
      current.modeBNoteVisible = false;
    } else {
      current.loginRequired = false;
      current.loginRequiredMessage = "";
      current.modeBNoteVisible = false;
      current.bannerTone = "error";
      current.bannerMessage = formatApiErrorMessage(err, "analyze");
    }

    if (targetTabId === activeTabId) {
      renderActiveTabJobState();
    }
  }
}

async function handleAnalyzeVideo() {
  await startAnalyzeForTab(activeTabId, { forceReanalyze: false });
}

async function fetchTabVideoState(tabId, options = {}) {
  if (typeof tabId !== "number") {
    renderVideoState(createEmptyVideoState());
    return;
  }

  const seq = ++requestSequence;
  const forceRefresh = Boolean(options.refresh);

  try {
    const response = await chrome.runtime.sendMessage({
      type: "TG_GET_TAB_VIDEO_STATE",
      tabId,
      refresh: forceRefresh,
    });

    if (seq !== requestSequence || tabId !== activeTabId) {
      return;
    }

    if (response && response.tabId === activeTabId) {
      renderVideoState(response.videoState);
    }
  } catch {
    if (seq === requestSequence && tabId === activeTabId) {
      renderVideoState(createEmptyVideoState());
    }
  }
}

async function loadInitialActiveTab() {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0] ? tabs[0] : null;
    if (!tab || typeof tab.id !== "number") {
      activeTabId = null;
      renderVideoState(createEmptyVideoState());
      return;
    }
    activeTabId = tab.id;
    currentWindowId = typeof tab.windowId === "number" ? tab.windowId : null;
    await fetchTabVideoState(activeTabId);
  } catch {
    activeTabId = null;
    renderVideoState(createEmptyVideoState());
  }
}

async function loadSettingsAndConsent() {
  try {
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.CONSENT,
      STORAGE_KEYS.BACKEND_URL,
      STORAGE_KEYS.CLIENT_TOKEN,
    ]);

    backendUrl = normalizeBackendUrl(stored[STORAGE_KEYS.BACKEND_URL]);
    clientToken =
      typeof stored[STORAGE_KEYS.CLIENT_TOKEN] === "string"
        ? stored[STORAGE_KEYS.CLIENT_TOKEN]
        : "";

    backendUrlInput.value = backendUrl;
    clientTokenInput.value = clientToken;
    consentBackendUrl.textContent = backendUrl;

    const consentRecord = stored[STORAGE_KEYS.CONSENT];
    consentAccepted = Boolean(consentRecord && consentRecord.accepted === true);
  } catch {
    backendUrl = DEFAULT_BACKEND_URL;
    clientToken = "";
    backendUrlInput.value = backendUrl;
    clientTokenInput.value = "";
    consentAccepted = false;
  }

  if (consentAccepted) {
    updateConsentUI();
  } else {
    consentBanner.classList.add("hidden");
    openConsentModal();
    renderActiveTabJobState();
  }
}

async function saveSettings() {
  const normalizedUrl = normalizeBackendUrl(backendUrlInput.value);
  if (!isValidHttpUrl(normalizedUrl)) {
    showSettingsFeedback("Enter a valid http:// or https:// URL.", true);
    return;
  }

  const nextToken = clientTokenInput.value;
  saveSettingsBtn.disabled = true;

  try {
    await chrome.storage.local.set({
      [STORAGE_KEYS.BACKEND_URL]: normalizedUrl,
      [STORAGE_KEYS.CLIENT_TOKEN]: nextToken,
    });
    backendUrl = normalizedUrl;
    clientToken = nextToken;
    backendUrlInput.value = normalizedUrl;
    consentBackendUrl.textContent = normalizedUrl;
    showSettingsFeedback("Saved", false);
    renderActiveTabJobState();
    await loadSessions();
  } catch {
    showSettingsFeedback("Failed to save settings.", true);
  } finally {
    saveSettingsBtn.disabled = false;
  }
}

async function acceptConsent() {
  consentAcceptBtn.disabled = true;
  try {
    await chrome.storage.local.set({
      [STORAGE_KEYS.CONSENT]: {
        accepted: true,
        acceptedAt: new Date().toISOString(),
      },
    });
    consentAccepted = true;
    updateConsentUI();
  } catch {
    consentAcceptBtn.disabled = false;
    return;
  }
  consentAcceptBtn.disabled = false;
}

function declineConsent() {
  consentAccepted = false;
  closeConsentModal();
  updateConsentUI();
}

async function checkBackend() {
  const targetBaseUrl = normalizeBackendUrl(backendUrl);

  checkBtn.disabled = true;
  errorMsg.classList.add("hidden");
  errorMsg.textContent = "";
  setBadge("Checking...", "badge-idle");

  try {
    const data = await api.checkHealth(targetBaseUrl);

    setBadge("Connected", "badge-ok");
    connValue.textContent = `Connected (v${(data && data.version) || "?"})`;
    dbValue.textContent = (data && data.db) || "unknown";
    ffmpegValue.textContent = data && data.ffmpeg ? "Available" : "Missing";
  } catch (err) {
    setBadge("Offline", "badge-offline");
    connValue.textContent = "Offline";
    dbValue.textContent = "—";
    ffmpegValue.textContent = "—";
    errorMsg.textContent = `Backend unreachable at ${targetBaseUrl} (${err.message}).`;
    errorMsg.classList.remove("hidden");
  } finally {
    checkBtn.disabled = false;
  }
}

// Event listeners
settingsToggleBtn.addEventListener("click", () => {
  const isHidden = settingsPanel.classList.toggle("hidden");
  settingsToggleBtn.setAttribute("aria-expanded", String(!isHidden));
});

tokenVisibilityBtn.addEventListener("click", () => {
  const showPassword = clientTokenInput.type === "password";
  clientTokenInput.type = showPassword ? "text" : "password";
  tokenVisibilityBtn.textContent = showPassword ? "Hide" : "Show";
  tokenVisibilityBtn.setAttribute("aria-label", showPassword ? "Hide token" : "Show token");
  tokenVisibilityBtn.setAttribute("aria-pressed", String(showPassword));
});

backendUrlInput.addEventListener("input", clearSettingsFeedback);
clientTokenInput.addEventListener("input", clearSettingsFeedback);
saveSettingsBtn.addEventListener("click", saveSettings);

openSettingsForTokenBtn.addEventListener("click", openSettingsAndFocusToken);
refreshSessionsBtn.addEventListener("click", () => {
  loadSessions();
});

consentAcceptBtn.addEventListener("click", acceptConsent);
consentDeclineBtn.addEventListener("click", declineConsent);
reviewConsentBtn.addEventListener("click", openConsentModal);

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !consentModal.classList.contains("hidden")) {
    declineConsent();
  }
});

refreshVideoBtn.addEventListener("click", () => {
  if (refreshFeedbackTimer !== null) {
    clearTimeout(refreshFeedbackTimer);
  }
  refreshVideoBtn.disabled = true;
  refreshVideoBtn.textContent = "Refreshing...";

  fetchTabVideoState(activeTabId, { refresh: true }).finally(() => {
    refreshFeedbackTimer = setTimeout(() => {
      refreshVideoBtn.textContent = "Refresh";
      refreshVideoBtn.disabled = false;
      refreshFeedbackTimer = null;
    }, 350);
  });
});

analyzeBtn.addEventListener("click", handleAnalyzeVideo);

modeBBtn.addEventListener("click", () => {
  if (typeof activeTabId !== "number") {
    return;
  }
  const state = getTabJobState(activeTabId);
  if (!state || !state.loginRequired) {
    return;
  }
  state.modeBNoteVisible = true;
  renderActiveTabJobState();
});

loginRequiredDismissBtn.addEventListener("click", () => {
  if (typeof activeTabId !== "number") {
    return;
  }
  stopPollingForTab(activeTabId);
  revokeFrameBlobUrls(getTabJobState(activeTabId));
  tabJobStates.delete(activeTabId);
  renderActiveTabJobState();
});

jobReanalyzeBtn.addEventListener("click", () => {
  startAnalyzeForTab(activeTabId, { forceReanalyze: true });
});

jobStopPollBtn.addEventListener("click", () => {
  if (typeof activeTabId !== "number") {
    return;
  }
  stopPollingForTab(activeTabId);
  renderActiveTabJobState();
});

jobDismissBtn.addEventListener("click", () => {
  if (typeof activeTabId !== "number") {
    return;
  }
  stopPollingForTab(activeTabId);
  revokeFrameBlobUrls(getTabJobState(activeTabId));
  tabJobStates.delete(activeTabId);
  renderActiveTabJobState();
});

jobRetryPollBtn.addEventListener("click", () => {
  if (typeof activeTabId !== "number") {
    return;
  }
  startPollingForTab(activeTabId);
});

visualPreviewToggleBtn.addEventListener("click", () => {
  if (typeof activeTabId !== "number") {
    return;
  }
  const state = getTabJobState(activeTabId);
  if (!state) {
    return;
  }
  state.visualPreviewOpen = !state.visualPreviewOpen;
  renderActiveTabJobState();

  if (
    state.visualPreviewOpen &&
    !state.visualFramesLoaded &&
    !state.visualFramesUnavailable &&
    !state.visualFramesLoading &&
    state.sessionId &&
    (state.visualFrameCount || 0) > 0
  ) {
    fetchVisualFramesForTab(activeTabId, state.sessionId, state.pollToken);
  }
});

for (const [btn, filterName] of [
  [visualFilterAllBtn, "all"],
  [visualFilterLowConfBtn, "low_confidence"],
  [visualFilterFormulasBtn, "formulas_diagrams"],
]) {
  btn.addEventListener("click", () => {
    if (typeof activeTabId !== "number") {
      return;
    }
    const state = getTabJobState(activeTabId);
    if (!state) {
      return;
    }
    state.visualFilter = filterName;
    renderActiveTabJobState();
  });
}

checkBtn.addEventListener("click", checkBackend);

window.addEventListener("beforeunload", stopAllPolling);

chrome.tabs.onActivated.addListener((activeInfo) => {
  if (
    currentWindowId !== null &&
    typeof activeInfo.windowId === "number" &&
    activeInfo.windowId !== currentWindowId
  ) {
    return;
  }
  activeTabId = activeInfo.tabId;
  renderActiveTabJobState();
  fetchTabVideoState(activeTabId);
});

chrome.runtime.onMessage.addListener((message) => {
  if (!message || message.type !== "TG_TAB_VIDEO_UPDATED") {
    return;
  }
  if (typeof message.tabId === "number") {
    clearStaleTabStateOnVideoSwitch(message.tabId, message.videoState);
  }
  if (typeof activeTabId !== "number" || message.tabId !== activeTabId) {
    return;
  }
  renderVideoState(message.videoState);
});

async function init() {
  renderVideoState(createEmptyVideoState());
  await loadSettingsAndConsent();
  await Promise.all([loadInitialActiveTab(), loadSessions()]);
}

init();
