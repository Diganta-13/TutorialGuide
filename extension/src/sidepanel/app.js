const DEFAULT_BACKEND_URL = "http://127.0.0.1:8000";
const STORAGE_KEYS = {
  CONSENT: "tg_privacy_consent",
  BACKEND_URL: "tg_backend_url",
  CLIENT_TOKEN: "tg_client_token",
};
const SESSIONS_PAGE_LIMIT = 20;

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
/** @type {Map<number, { busy: boolean, tone: string, message: string, sessionId: string | null, jobId: string | null, status: string | null }>} */
const tabActionStates = new Map();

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
  switch (String(status || "").toLowerCase()) {
    case "indexed":
    case "ready":
      return "badge-ok";
    case "partial":
    case "queued":
    case "ingesting":
    case "analyzing":
    case "processing":
    case "rendering":
      return "badge-warn";
    case "failed":
      return "badge-offline";
    default:
      return "badge-idle";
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

function getTabActionState(tabId) {
  if (typeof tabId !== "number") {
    return null;
  }
  return tabActionStates.get(tabId) || null;
}

function renderActiveTabActionState() {
  const actionState = getTabActionState(activeTabId);

  if (!actionState || !actionState.message) {
    analyzeBanner.textContent = "";
    analyzeBanner.className = "notice notice-info hidden";
  } else {
    const toneClass =
      actionState.tone === "success"
        ? "notice-success"
        : actionState.tone === "warning"
          ? "notice-amber"
          : actionState.tone === "error"
            ? "notice-error"
            : "notice-info";
    analyzeBanner.textContent = actionState.message;
    analyzeBanner.className = `notice ${toneClass}`;
  }

  const isBusy = Boolean(actionState && actionState.busy);
  analyzeBtn.textContent = isBusy ? "Analyzing..." : "Analyze Full Video";
  updateAnalyzeButton();
}

function setTabActionState(tabId, nextState) {
  if (typeof tabId !== "number") {
    return;
  }
  if (!nextState) {
    tabActionStates.delete(tabId);
  } else {
    tabActionStates.set(tabId, nextState);
  }
  if (tabId === activeTabId) {
    renderActiveTabActionState();
  }
}

function updateAnalyzeButton() {
  const actionState = getTabActionState(activeTabId);
  const isBusy = Boolean(actionState && actionState.busy);
  const canAnalyze = Boolean(
    currentVideoState.hasVideo &&
      !currentVideoState.isAdPlaying &&
      consentAccepted &&
      !isBusy
  );
  analyzeBtn.disabled = !canAnalyze;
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

  renderActiveTabActionState();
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
  updateAnalyzeButton();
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
  li.className = "session-item";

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

  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "btn-danger btn-compact";
  deleteBtn.disabled = !sessionId || isDeleting;
  deleteBtn.textContent = isDeleting ? "Deleting..." : "Delete";
  deleteBtn.addEventListener("click", () => handleDeleteSession(sessionId, deleteBtn));

  footer.appendChild(updatedEl);
  footer.appendChild(deleteBtn);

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

async function handleAnalyzeVideo() {
  if (!currentVideoState.hasVideo || currentVideoState.isAdPlaying || !consentAccepted) {
    return;
  }

  const targetTabId = activeTabId;
  if (typeof targetTabId !== "number") {
    return;
  }

  if (!hasConfiguredToken()) {
    setTabActionState(targetTabId, {
      busy: false,
      tone: "warning",
      message: "Set X-TG-Client-Token in Settings before analyzing videos.",
      sessionId: null,
      jobId: null,
      status: null,
    });
    openSettingsAndFocusToken();
    return;
  }

  const videoUrl = currentVideoState.pageUrl;
  if (!videoUrl) {
    setTabActionState(targetTabId, {
      busy: false,
      tone: "error",
      message: "Cannot analyze: detected video has no page URL.",
      sessionId: null,
      jobId: null,
      status: null,
    });
    return;
  }

  const payload = {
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
    force_reanalyze: false,
  };

  setTabActionState(targetTabId, {
    busy: true,
    tone: "info",
    message: "Submitting video for analysis...",
    sessionId: null,
    jobId: null,
    status: "submitting",
  });

  try {
    const result = await api.analyzeSession(backendUrl, clientToken, payload);
    const sessionId = result && typeof result.session_id === "string" ? result.session_id : null;
    const jobId = result && typeof result.job_id === "string" ? result.job_id : null;
    const initialStatus = result && typeof result.status === "string" ? result.status : "queued";
    const isCached = Boolean(result && result.cached);

    let message = isCached
      ? `Session ready from cache (${initialStatus}).`
      : `Analysis ${initialStatus}${sessionId ? ` (session ${sessionId.slice(0, 8)}...)` : ""}.`;
    let resolvedStatus = initialStatus;

    if (jobId) {
      try {
        const job = await api.getJobStatus(backendUrl, clientToken, jobId);
        if (job && typeof job === "object") {
          resolvedStatus =
            typeof job.status === "string" && job.status ? job.status : resolvedStatus;
          const progress =
            typeof job.progress_pct === "number" && Number.isFinite(job.progress_pct)
              ? ` · ${Math.round(job.progress_pct)}%`
              : "";
          const stage = typeof job.stage === "string" && job.stage ? ` (${job.stage})` : "";
          const readyNote = job.chat_ready ? " · chat ready" : "";
          message = `Job ${resolvedStatus}${stage}${progress}${readyNote}`;
        }
      } catch {
        // Keep the initial analyze success message if the single job check fails.
      }
    }

    setTabActionState(targetTabId, {
      busy: false,
      tone: "success",
      message,
      sessionId,
      jobId,
      status: resolvedStatus,
    });

    await loadSessions();
  } catch (err) {
    setTabActionState(targetTabId, {
      busy: false,
      tone: "error",
      message: formatApiErrorMessage(err, "analyze"),
      sessionId: null,
      jobId: null,
      status: null,
    });
  }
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
    updateAnalyzeButton();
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
checkBtn.addEventListener("click", checkBackend);

chrome.tabs.onActivated.addListener((activeInfo) => {
  if (
    currentWindowId !== null &&
    typeof activeInfo.windowId === "number" &&
    activeInfo.windowId !== currentWindowId
  ) {
    return;
  }
  activeTabId = activeInfo.tabId;
  renderActiveTabActionState();
  fetchTabVideoState(activeTabId);
});

chrome.runtime.onMessage.addListener((message) => {
  if (!message || message.type !== "TG_TAB_VIDEO_UPDATED") {
    return;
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
