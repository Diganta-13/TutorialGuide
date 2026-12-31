((globalScope) => {
  class ApiError extends Error {
    constructor({ status = 0, code = "UNKNOWN_ERROR", message = "Request failed.", details = null } = {}) {
      super(message);
      this.name = "ApiError";
      this.status = status;
      this.code = code;
      this.details = details;
    }
  }

  function normalizeBaseUrl(baseUrl) {
    const trimmed = typeof baseUrl === "string" ? baseUrl.trim() : "";
    return trimmed.replace(/\/+$/, "");
  }

  function buildAuthHeaders(token, hasJsonBody = false) {
    const headers = {
      Accept: "application/json",
      "X-TG-Client-Token": typeof token === "string" ? token.trim() : "",
    };
    if (hasJsonBody) {
      headers["Content-Type"] = "application/json";
    }
    return headers;
  }

  function parseJsonSafely(text) {
    if (!text) {
      return null;
    }
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  async function requestJson(url, options = {}) {
    let response;
    try {
      response = await fetch(url, options);
    } catch (err) {
      throw new ApiError({
        status: 0,
        code: "NETWORK_ERROR",
        message: (err && err.message) || "Network request failed.",
        details: null,
      });
    }

    const rawText = await response.text();
    const parsed = parseJsonSafely(rawText);

    if (!response.ok) {
      if (parsed && parsed.error && typeof parsed.error === "object") {
        throw new ApiError({
          status: response.status,
          code:
            typeof parsed.error.code === "string" && parsed.error.code
              ? parsed.error.code
              : `HTTP_${response.status}`,
          message:
            typeof parsed.error.message === "string" && parsed.error.message
              ? parsed.error.message
              : response.statusText || "Request failed.",
          details: parsed.error.details !== undefined ? parsed.error.details : null,
        });
      }

      const fallbackMessage =
        (parsed && typeof parsed.detail === "string" && parsed.detail) ||
        response.statusText ||
        `HTTP ${response.status}`;

      throw new ApiError({
        status: response.status,
        code: `HTTP_${response.status}`,
        message: fallbackMessage,
        details: parsed !== null ? parsed : rawText || null,
      });
    }

    if (rawText && parsed === null) {
      throw new ApiError({
        status: response.status,
        code: "INVALID_JSON",
        message: "Server returned a non-JSON response.",
        details: rawText,
      });
    }

    return parsed;
  }

  function checkHealth(baseUrl) {
    const root = normalizeBaseUrl(baseUrl);
    return requestJson(`${root}/health`, {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
    });
  }

  function listSessions(baseUrl, token, { limit = 20, offset = 0 } = {}) {
    const root = normalizeBaseUrl(baseUrl);
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    });
    return requestJson(`${root}/api/v1/sessions?${params.toString()}`, {
      method: "GET",
      headers: buildAuthHeaders(token, false),
    });
  }

  function analyzeSession(baseUrl, token, payload = {}) {
    const root = normalizeBaseUrl(baseUrl);
    const body = {
      url: payload.url,
      title: typeof payload.title === "string" ? payload.title : null,
      duration_sec:
        typeof payload.duration_sec === "number" && Number.isFinite(payload.duration_sec)
          ? Math.floor(payload.duration_sec)
          : null,
      language: typeof payload.language === "string" && payload.language ? payload.language : "en",
      mode: typeof payload.mode === "string" && payload.mode ? payload.mode : "auto",
      force_reanalyze: Boolean(payload.force_reanalyze),
    };
    return requestJson(`${root}/api/v1/sessions/analyze`, {
      method: "POST",
      headers: buildAuthHeaders(token, true),
      body: JSON.stringify(body),
    });
  }

  function deleteSession(baseUrl, token, sessionId) {
    const root = normalizeBaseUrl(baseUrl);
    return requestJson(`${root}/api/v1/sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
      headers: buildAuthHeaders(token, false),
    });
  }

  function getSessionDetail(baseUrl, token, sessionId) {
    const root = normalizeBaseUrl(baseUrl);
    return requestJson(`${root}/api/v1/sessions/${encodeURIComponent(sessionId)}`, {
      method: "GET",
      headers: buildAuthHeaders(token, false),
    });
  }

  function listVisualFrames(baseUrl, token, sessionId) {
    const root = normalizeBaseUrl(baseUrl);
    return requestJson(`${root}/api/v1/sessions/${encodeURIComponent(sessionId)}/frames`, {
      method: "GET",
      headers: buildAuthHeaders(token, false),
    });
  }

  function getJobStatus(baseUrl, token, jobId) {
    const root = normalizeBaseUrl(baseUrl);
    return requestJson(`${root}/api/v1/jobs/${encodeURIComponent(jobId)}`, {
      method: "GET",
      headers: buildAuthHeaders(token, false),
    });
  }

  const api = {
    ApiError,
    normalizeBaseUrl,
    checkHealth,
    listSessions,
    getSessionDetail,
    listVisualFrames,
    analyzeSession,
    deleteSession,
    getJobStatus,
  };

  globalScope.TGApi = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
