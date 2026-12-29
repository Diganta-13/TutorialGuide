(() => {
  if (window.__TG_VIDEO_DETECTOR_LOADED__) {
    return;
  }
  window.__TG_VIDEO_DETECTOR_LOADED__ = true;

  const MIN_VIDEO_WIDTH = 200;
  const MIN_VIDEO_HEIGHT = 120;
  const SCAN_DEBOUNCE_MS = 250;
  const SCROLL_THROTTLE_MS = 400;
  const RESIZE_THROTTLE_MS = 250;

  const YOUTUBE_HOST_RE = /(^|\.)youtube(-nocookie)?\.com$/i;
  const YOUTU_BE_HOST_RE = /(^|\.)youtu\.be$/i;
  const VIDEO_EVENTS = [
    "loadedmetadata",
    "durationchange",
    "canplay",
    "play",
    "pause",
    "ended",
    "emptied",
  ];

  const trackedVideos = new WeakSet();
  const observedAdPlayers = new WeakSet();

  let isExtensionAlive = true;
  let lastEmittedSignature = null;
  let lastKnownHref = window.location.href;
  let hasReportedActiveOrAd = false;
  let scanTimer = null;
  let scrollTimer = null;
  let resizeTimer = null;
  let domObserver = null;
  let adClassObserver = null;

  function isIframeContext() {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  }

  function isYouTubeHost(hostname) {
    return YOUTUBE_HOST_RE.test(hostname || "");
  }

  function isYouTubePage() {
    return isYouTubeHost(window.location.hostname);
  }

  function extractYouTubeVideoId(urlStr) {
    try {
      const parsed = new URL(urlStr);
      const host = parsed.hostname;
      const path = parsed.pathname;

      if (YOUTU_BE_HOST_RE.test(host)) {
        const seg = path.split("/").filter(Boolean)[0];
        return seg ? seg.trim() : null;
      }

      if (!isYouTubeHost(host)) {
        return null;
      }

      if (path === "/watch" || path.startsWith("/watch/")) {
        const v = parsed.searchParams.get("v");
        return v ? v.trim() : null;
      }

      const match = path.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/i);
      if (match && match[1]) {
        return match[1].trim();
      }

      return null;
    } catch {
      return null;
    }
  }

  function getCanonicalKey(urlStr) {
    const ytId = extractYouTubeVideoId(urlStr);
    if (ytId) {
      return `yt:${ytId}`;
    }

    try {
      const parsed = new URL(urlStr);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return null;
      }
      parsed.hash = "";
      return parsed.toString();
    } catch {
      return null;
    }
  }

  function cleanYouTubeTitle(rawTitle) {
    if (!rawTitle) {
      return "";
    }
    return rawTitle
      .replace(/^\(\d+\)\s+/, "")
      .replace(/\s*-\s*YouTube\s*$/i, "")
      .trim();
  }

  function getPageTitle() {
    if (isYouTubePage()) {
      const path = window.location.pathname;
      if (path === "/watch" || path.startsWith("/watch/")) {
        const heading =
          document.querySelector("h1.ytd-watch-metadata yt-formatted-string") ||
          document.querySelector("#title h1 yt-formatted-string") ||
          document.querySelector("ytd-watch-metadata h1");
        const headingText = heading && heading.textContent ? heading.textContent.trim() : "";
        if (headingText) {
          return headingText;
        }
      }

      if (isIframeContext()) {
        const embedTitle = document.querySelector(".ytp-title-link");
        const embedText =
          embedTitle && embedTitle.textContent ? embedTitle.textContent.trim() : "";
        if (embedText) {
          return embedText;
        }
      }

      const cleaned = cleanYouTubeTitle(document.title);
      if (cleaned) {
        return cleaned;
      }
    }

    return (document.title || "").trim();
  }

  function getYouTubePlayerContainers() {
    const moviePlayer = document.getElementById("movie_player");
    if (moviePlayer && moviePlayer.classList.contains("html5-video-player")) {
      return [moviePlayer];
    }
    return Array.from(document.querySelectorAll(".html5-video-player"));
  }

  function isYouTubeAdShowing() {
    if (!isYouTubePage()) {
      return false;
    }
    const players = getYouTubePlayerContainers();
    for (const player of players) {
      if (
        player.classList.contains("ad-showing") ||
        player.classList.contains("ad-interrupting")
      ) {
        return true;
      }
    }
    return false;
  }

  function toFiniteFloor(value) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      return null;
    }
    return Math.floor(value);
  }

  function hasVideoSource(video) {
    if (video.currentSrc || video.src) {
      return true;
    }
    const source = video.querySelector("source[src]");
    return Boolean(source && source.getAttribute("src"));
  }

  function isHiddenOrZeroOpacity(video) {
    if (video.getAttribute("aria-hidden") === "true") {
      return true;
    }
    const style = window.getComputedStyle(video);
    if (!style) {
      return false;
    }
    if (style.display === "none" || style.visibility === "hidden") {
      return true;
    }
    const opacity = parseFloat(style.opacity);
    if (Number.isFinite(opacity) && opacity <= 0) {
      return true;
    }
    return false;
  }

  function isYouTubeMainVideo(video) {
    if (!isYouTubePage()) {
      return false;
    }
    if (video.classList.contains("html5-main-video")) {
      return true;
    }
    const moviePlayer = document.getElementById("movie_player");
    return Boolean(moviePlayer && moviePlayer.contains(video));
  }

  function isDecorativeBackgroundVideo(video) {
    if (isYouTubeMainVideo(video)) {
      return false;
    }
    const isMutedAutoLoop =
      video.loop && video.muted && video.autoplay && !video.controls;
    if (!isMutedAutoLoop) {
      return false;
    }
    return Boolean(
      video.closest('[aria-hidden="true"], [role="presentation"], .bg-video, .background-video, [data-bg-video]')
    );
  }

  function getVisibleMetrics(video) {
    const rect = video.getBoundingClientRect();
    const renderedWidth = Math.max(0, rect.width);
    const renderedHeight = Math.max(0, rect.height);
    const renderedArea = Math.round(renderedWidth * renderedHeight);

    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;

    const visibleWidth = Math.max(0, Math.min(rect.right, vw) - Math.max(rect.left, 0));
    const visibleHeight = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
    const visibleArea = Math.round(visibleWidth * visibleHeight);

    return {
      renderedWidth,
      renderedHeight,
      renderedArea,
      visibleArea,
    };
  }

  function selectBestVideo() {
    const videos = Array.from(document.querySelectorAll("video"));
    if (videos.length === 0) {
      return null;
    }

    const totalVideos = videos.length;
    const candidates = [];

    for (const video of videos) {
      attachVideoListeners(video);

      const isMainPlayer =
        isYouTubeMainVideo(video) ||
        (totalVideos === 1 && !isDecorativeBackgroundVideo(video));

      if (isHiddenOrZeroOpacity(video)) {
        continue;
      }

      if (isDecorativeBackgroundVideo(video)) {
        continue;
      }

      const metrics = getVisibleMetrics(video);
      if (
        metrics.renderedWidth < MIN_VIDEO_WIDTH ||
        metrics.renderedHeight < MIN_VIDEO_HEIGHT
      ) {
        continue;
      }

      const hasSource = hasVideoSource(video);
      if (video.readyState === 0 && !hasSource && !isMainPlayer) {
        continue;
      }

      const isLoaded = video.readyState >= 1 || hasSource;
      const isActive = !video.paused && !video.ended && video.readyState >= 2;
      const isVisible = metrics.visibleArea > 0;
      const baseArea = isVisible ? metrics.visibleArea : metrics.renderedArea;

      // Prefer loaded, active, visible, larger players without letting small previews beat a paused main player.
      let score = baseArea;
      if (isActive) {
        score *= 1.5;
      }
      if (isMainPlayer) {
        score *= 1.25;
      }
      if (!isLoaded) {
        score *= 0.2;
      }
      if (!isVisible && !isMainPlayer) {
        score *= 0.1;
      }

      candidates.push({
        video,
        visibleArea: metrics.visibleArea,
        renderedArea: metrics.renderedArea,
        isMainPlayer,
        isLoaded,
        isActive,
        score,
      });
    }

    if (candidates.length === 0) {
      return null;
    }

    candidates.sort((a, b) => {
      if (a.isMainPlayer !== b.isMainPlayer && isYouTubePage()) {
        return a.isMainPlayer ? -1 : 1;
      }
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      if (b.visibleArea !== a.visibleArea) {
        return b.visibleArea - a.visibleArea;
      }
      return b.renderedArea - a.renderedArea;
    });

    return candidates[0];
  }

  function buildBasePayload() {
    const pageUrl = window.location.href;
    return {
      hasVideo: false,
      isAdPlaying: false,
      pageUrl,
      canonicalKey: getCanonicalKey(pageUrl),
      title: getPageTitle(),
      durationSec: null,
      currentTimeSec: null,
      paused: true,
      visibleArea: 0,
      isIframe: isIframeContext(),
    };
  }

  function detectVideoState() {
    const payload = buildBasePayload();

    if (isYouTubeAdShowing()) {
      const adVideo = document.querySelector("#movie_player video, video");
      payload.hasVideo = false;
      payload.isAdPlaying = true;
      payload.paused = adVideo ? Boolean(adVideo.paused) : false;
      payload.visibleArea = 0;
      return payload;
    }

    const best = selectBestVideo();
    if (!best) {
      return payload;
    }

    const { video, visibleArea } = best;
    payload.hasVideo = true;
    payload.isAdPlaying = false;
    payload.durationSec = toFiniteFloor(video.duration);
    payload.currentTimeSec = toFiniteFloor(video.currentTime);
    payload.paused = Boolean(video.paused);
    payload.visibleArea = visibleArea;
    return payload;
  }

  function computeEmissionSignature(state) {
    // Bucket visibleArea to avoid noisy re-emits from minor scroll jitter while catching big changes.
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

  function cleanupObservers() {
    isExtensionAlive = false;
    if (scanTimer !== null) {
      clearTimeout(scanTimer);
      scanTimer = null;
    }
    if (scrollTimer !== null) {
      clearTimeout(scrollTimer);
      scrollTimer = null;
    }
    if (resizeTimer !== null) {
      clearTimeout(resizeTimer);
      resizeTimer = null;
    }
    if (domObserver) {
      domObserver.disconnect();
      domObserver = null;
    }
    if (adClassObserver) {
      adClassObserver.disconnect();
      adClassObserver = null;
    }
  }

  function sendStateToBackground(state) {
    if (!isExtensionAlive) {
      return;
    }
    try {
      if (!chrome.runtime || !chrome.runtime.id) {
        cleanupObservers();
        return;
      }
      chrome.runtime
        .sendMessage({
          type: "TG_VIDEO_STATE",
          payload: state,
        })
        .catch(() => {
          // Service worker may be restarting or extension context may have been invalidated.
        });
    } catch {
      cleanupObservers();
    }
  }

  function emitVideoState(state, force = false) {
    const isActiveOrAd = state.hasVideo || state.isAdPlaying;

    // Avoid spamming from empty non-video subframes unless explicitly requested or clearing a prior report.
    if (state.isIframe && !force && !isActiveOrAd && !hasReportedActiveOrAd) {
      return;
    }

    const signature = computeEmissionSignature(state);
    if (!force && signature === lastEmittedSignature) {
      return;
    }

    lastEmittedSignature = signature;
    if (isActiveOrAd) {
      hasReportedActiveOrAd = true;
    } else if (state.isIframe) {
      hasReportedActiveOrAd = false;
    }

    sendStateToBackground(state);
  }

  function runDetection(force = false) {
    if (!isExtensionAlive) {
      return;
    }
    observeYouTubeAdPlayers();
    const state = detectVideoState();
    emitVideoState(state, force);
  }

  function scheduleDetection(delayMs = SCAN_DEBOUNCE_MS, force = false) {
    if (!isExtensionAlive) {
      return;
    }
    if (scanTimer !== null) {
      clearTimeout(scanTimer);
    }
    scanTimer = setTimeout(() => {
      scanTimer = null;
      runDetection(force);
    }, delayMs);
  }

  function handleVideoEvent() {
    scheduleDetection(60, false);
  }

  function attachVideoListeners(video) {
    if (!video || trackedVideos.has(video)) {
      return;
    }
    trackedVideos.add(video);
    for (const eventName of VIDEO_EVENTS) {
      video.addEventListener(eventName, handleVideoEvent, { passive: true });
    }
  }

  function observeYouTubeAdPlayers() {
    if (!isYouTubePage() || !adClassObserver) {
      return;
    }
    const players = getYouTubePlayerContainers();
    for (const player of players) {
      if (observedAdPlayers.has(player)) {
        continue;
      }
      observedAdPlayers.add(player);
      adClassObserver.observe(player, {
        attributes: true,
        attributeFilter: ["class"],
      });
    }
  }

  function handleUrlChangeCheck() {
    if (window.location.href !== lastKnownHref) {
      lastKnownHref = window.location.href;
      scheduleDetection(100, true);
    }
  }

  function setupObservers() {
    if (isYouTubePage()) {
      adClassObserver = new MutationObserver(() => {
        runDetection(false);
      });
      observeYouTubeAdPlayers();

      const onYouTubeNavigate = () => {
        lastKnownHref = window.location.href;
        scheduleDetection(150, true);
      };

      window.addEventListener("yt-navigate-finish", onYouTubeNavigate, true);
      document.addEventListener("yt-navigate-finish", onYouTubeNavigate, true);
      window.addEventListener("yt-page-data-updated", () => scheduleDetection(150, false), true);
    }

    window.addEventListener("popstate", () => {
      lastKnownHref = window.location.href;
      scheduleDetection(120, true);
    });
    window.addEventListener("hashchange", () => {
      lastKnownHref = window.location.href;
      scheduleDetection(120, false);
    });

    window.addEventListener(
      "scroll",
      () => {
        if (scrollTimer !== null) {
          return;
        }
        scrollTimer = setTimeout(() => {
          scrollTimer = null;
          runDetection(false);
        }, SCROLL_THROTTLE_MS);
      },
      { passive: true, capture: true }
    );

    window.addEventListener(
      "resize",
      () => {
        if (resizeTimer !== null) {
          return;
        }
        resizeTimer = setTimeout(() => {
          resizeTimer = null;
          runDetection(false);
        }, RESIZE_THROTTLE_MS);
      },
      { passive: true }
    );

    domObserver = new MutationObserver((mutations) => {
      handleUrlChangeCheck();

      let shouldRescan = false;
      for (const mutation of mutations) {
        if (mutation.addedNodes && mutation.addedNodes.length > 0) {
          for (const node of mutation.addedNodes) {
            if (node.nodeType !== Node.ELEMENT_NODE) {
              continue;
            }
            if (node.tagName === "VIDEO") {
              attachVideoListeners(node);
              shouldRescan = true;
            } else if (node.querySelector && node.querySelector("video")) {
              shouldRescan = true;
            } else if (
              isYouTubePage() &&
              (node.id === "movie_player" ||
                (node.classList && node.classList.contains("html5-video-player")))
            ) {
              shouldRescan = true;
            }
          }
        }
      }

      if (shouldRescan) {
        scheduleDetection(SCAN_DEBOUNCE_MS, false);
      }
    });

    if (document.documentElement) {
      domObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== "TG_REQUEST_VIDEO_STATE") {
      return false;
    }
    const state = detectVideoState();
    emitVideoState(state, true);
    sendResponse({ ok: true, videoState: state });
    return false;
  });

  setupObservers();
  runDetection(false);
})();
