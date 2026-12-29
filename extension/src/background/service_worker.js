chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err) => console.error("Failed to set side panel behavior:", err));
});

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.error("Failed to set side panel behavior:", err));

/** @type {Map<number, Map<number, object>>} */
const tabFrameStates = new Map();
/** @type {Map<number, string>} */
const lastBroadcastSignatureByTab = new Map();
/** @type {Map<number, string>} */
const lastKnownUrlByTab = new Map();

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

function normalizeVideoState(raw) {
  if (!raw || typeof raw !== "object") {
    return createEmptyVideoState();
  }
  const hasVideo = Boolean(raw.hasVideo);
  const isAdPlaying = Boolean(raw.isAdPlaying);
  return {
    hasVideo,
    isAdPlaying: hasVideo ? false : isAdPlaying,
    pageUrl: typeof raw.pageUrl === "string" ? raw.pageUrl : null,
    canonicalKey: typeof raw.canonicalKey === "string" ? raw.canonicalKey : null,
    title: typeof raw.title === "string" ? raw.title : "",
    durationSec:
      typeof raw.durationSec === "number" && Number.isFinite(raw.durationSec)
        ? Math.floor(raw.durationSec)
        : null,
    currentTimeSec:
      typeof raw.currentTimeSec === "number" && Number.isFinite(raw.currentTimeSec)
        ? Math.floor(raw.currentTimeSec)
        : null,
    paused: typeof raw.paused === "boolean" ? raw.paused : true,
    visibleArea:
      typeof raw.visibleArea === "number" && Number.isFinite(raw.visibleArea) && raw.visibleArea > 0
        ? Math.round(raw.visibleArea)
        : 0,
    isIframe: Boolean(raw.isIframe),
  };
}

function computeStateSignature(state) {
  const areaBucket =
    state.visibleArea === 0 ? 0 : Math.round(state.visibleArea / 10000);
  return JSON.stringify([
    state.hasVideo,
    state.isAdPlaying,
    state.pageUrl,
    state.canonicalKey,
    state.title,
    state.durationSec,
    state.paused,
    areaBucket,
    state.isIframe,
  ]);
}

function getBestVideoForTab(tabId) {
  const frameMap = tabFrameStates.get(tabId);
  if (!frameMap || frameMap.size === 0) {
    return createEmptyVideoState();
  }

  let bestVideo = null;
  let adFallback = null;

  for (const state of frameMap.values()) {
    if (state.hasVideo) {
      if (!bestVideo) {
        bestVideo = state;
        continue;
      }
      if (state.visibleArea > bestVideo.visibleArea) {
        bestVideo = state;
        continue;
      }
      if (state.visibleArea === bestVideo.visibleArea) {
        // Tie-breaker: prefer main frame over iframe, then known duration.
        if (bestVideo.isIframe && !state.isIframe) {
          bestVideo = state;
        } else if (
          bestVideo.isIframe === state.isIframe &&
          bestVideo.durationSec === null &&
          state.durationSec !== null
        ) {
          bestVideo = state;
        }
      }
    } else if (state.isAdPlaying && !adFallback) {
      adFallback = state;
    }
  }

  if (bestVideo) {
    return bestVideo;
  }

  if (adFallback) {
    return adFallback;
  }

  const topFrameState = frameMap.get(0);
  if (topFrameState) {
    return {
      ...createEmptyVideoState(),
      pageUrl: topFrameState.pageUrl,
      canonicalKey: topFrameState.canonicalKey,
      title: topFrameState.title,
    };
  }

  return createEmptyVideoState();
}

function broadcastTabVideoUpdated(tabId, videoState) {
  try {
    chrome.runtime
      .sendMessage({
        type: "TG_TAB_VIDEO_UPDATED",
        tabId,
        videoState,
      })
      .catch(() => {
        // Side Panel may not be open.
      });
  } catch {
    // Ignore runtime send errors when no receiver is available.
  }
}

function notifyIfBestVideoChanged(tabId) {
  const bestVideo = getBestVideoForTab(tabId);
  const signature = computeStateSignature(bestVideo);
  if (signature === lastBroadcastSignatureByTab.get(tabId)) {
    return;
  }
  lastBroadcastSignatureByTab.set(tabId, signature);
  broadcastTabVideoUpdated(tabId, bestVideo);
}

function isHttpUrl(url) {
  return typeof url === "string" && (url.startsWith("http://") || url.startsWith("https://"));
}

function requestTabVideoState(tabId) {
  chrome.tabs.get(tabId, (tab) => {
    if (chrome.runtime.lastError || !tab || !isHttpUrl(tab.url)) {
      return;
    }
    try {
      chrome.tabs
        .sendMessage(tabId, { type: "TG_REQUEST_VIDEO_STATE" })
        .catch(() => {
          // Content script may not be injected yet or page restricts scripts.
        });
    } catch {
      // Ignore messaging failures on restricted tabs.
    }
  });
}

function clearTabState(tabId, keepKnownUrl = false) {
  tabFrameStates.delete(tabId);
  if (!keepKnownUrl) {
    lastKnownUrlByTab.delete(tabId);
    lastBroadcastSignatureByTab.delete(tabId);
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  clearTabState(tabId, false);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const hasUrlChange =
    typeof changeInfo.url === "string" &&
    changeInfo.url !== lastKnownUrlByTab.get(tabId);

  if (hasUrlChange) {
    lastKnownUrlByTab.set(tabId, changeInfo.url);
    clearTabState(tabId, true);
    notifyIfBestVideoChanged(tabId);
    requestTabVideoState(tabId);
    return;
  }

  if (changeInfo.status === "complete") {
    if (tab && typeof tab.url === "string") {
      lastKnownUrlByTab.set(tabId, tab.url);
    }
    clearTabState(tabId, true);
    requestTabVideoState(tabId);
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  const bestVideo = getBestVideoForTab(tabId);
  lastBroadcastSignatureByTab.set(tabId, computeStateSignature(bestVideo));
  broadcastTabVideoUpdated(tabId, bestVideo);

  if (!tabFrameStates.has(tabId)) {
    requestTabVideoState(tabId);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== "object") {
    return false;
  }

  if (message.type === "TG_VIDEO_STATE") {
    const tabId = sender && sender.tab ? sender.tab.id : null;
    if (typeof tabId !== "number") {
      return false;
    }
    const frameId = sender && typeof sender.frameId === "number" ? sender.frameId : 0;
    const rawState = message.payload && typeof message.payload === "object" ? message.payload : message;
    const normalized = normalizeVideoState(rawState);

    let frameMap = tabFrameStates.get(tabId);
    if (!frameMap) {
      frameMap = new Map();
      tabFrameStates.set(tabId, frameMap);
    }
    frameMap.set(frameId, normalized);

    if (sender.tab.url && !lastKnownUrlByTab.has(tabId)) {
      lastKnownUrlByTab.set(tabId, sender.tab.url);
    }

    notifyIfBestVideoChanged(tabId);
    return false;
  }

  if (message.type === "TG_GET_TAB_VIDEO_STATE") {
    const requestedTabId =
      typeof message.tabId === "number" ? message.tabId : null;
    const forceRefresh = Boolean(message.refresh);

    if (requestedTabId !== null) {
      if (forceRefresh || !tabFrameStates.has(requestedTabId)) {
        requestTabVideoState(requestedTabId);
      }
      sendResponse({
        tabId: requestedTabId,
        videoState: getBestVideoForTab(requestedTabId),
      });
      return false;
    }

    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const activeTab = tabs && tabs[0] ? tabs[0] : null;
      if (!activeTab || typeof activeTab.id !== "number") {
        sendResponse({
          tabId: null,
          videoState: createEmptyVideoState(),
        });
        return;
      }
      const tabId = activeTab.id;
      if (forceRefresh || !tabFrameStates.has(tabId)) {
        requestTabVideoState(tabId);
      }
      sendResponse({
        tabId,
        videoState: getBestVideoForTab(tabId),
      });
    });
    return true;
  }

  return false;
});
