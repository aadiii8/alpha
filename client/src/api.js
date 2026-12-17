const ACCESS_KEY_STORAGE = "alpha.accessKey";
const authListeners = new Set();

export function getStoredAccessKey() {
  try {
    return sessionStorage.getItem(ACCESS_KEY_STORAGE) || "";
  } catch {
    return "";
  }
}

export function setStoredAccessKey(key) {
  try {
    if (key) {
      sessionStorage.setItem(ACCESS_KEY_STORAGE, key);
    } else {
      sessionStorage.removeItem(ACCESS_KEY_STORAGE);
    }
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

export function subscribeAuthRequired(listener) {
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}

function notifyAuthRequired(message) {
  for (const listener of authListeners) {
    listener(message);
  }
}

function withAccessKeyHeaders(extraHeaders = {}) {
  const key = getStoredAccessKey();
  if (!key) return extraHeaders;
  return {
    ...extraHeaders,
    "x-access-key": key,
  };
}

/**
 * Normalized API error carrying HTTP status so UI components can display clear feedback.
 */
export class ApiError extends Error {
  constructor(message, status = 500, data = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
  }
}

async function requestJson(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      ...options,
      headers: withAccessKeyHeaders(options.headers),
    });
  } catch {
    throw new ApiError("Could not reach the Alpha server. Make sure the backend is running.", 0);
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const message = body?.error || `Request failed with status ${response.status}.`;
    if (response.status === 401) {
      notifyAuthRequired(message);
    }
    throw new ApiError(message, response.status, body);
  }

  return body;
}

export async function verifyAccessKey(candidateKey) {
  const trimmed = candidateKey.trim();
  if (!trimmed) {
    throw new ApiError("Please enter an access key.", 401);
  }

  let response;
  try {
    response = await fetch("/api/documents", {
      headers: { "x-access-key": trimmed },
    });
  } catch {
    throw new ApiError("Could not reach the Alpha server. Make sure the backend is running.", 0);
  }

  if (response.status === 401) {
    const body = await response.json().catch(() => null);
    throw new ApiError(body?.error || "Invalid access key.", 401, body);
  }

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(body?.error || `Request failed with status ${response.status}.`, response.status, body);
  }

  setStoredAccessKey(trimmed);
  return true;
}

export async function fetchDocuments() {
  const data = await requestJson("/api/documents");
  return data.documents || [];
}

export async function uploadDocument(file) {
  const formData = new FormData();
  formData.append("file", file);

  const data = await requestJson("/api/documents", {
    method: "POST",
    body: formData,
  });
  return data.document;
}

export async function deleteDocument(id) {
  return requestJson(`/api/documents/${id}`, {
    method: "DELETE",
  });
}

export async function fetchChatModes() {
  return requestJson("/api/chat/modes");
}

export async function askQuestion({ question, documentIds, mode = "fast" }) {
  return requestJson("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, documentIds, mode }),
  });
}

export async function fetchConversations() {
  const data = await requestJson("/api/conversations");
  return data.conversations || [];
}

export async function createConversation(title = "New chat") {
  const data = await requestJson("/api/conversations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  return data.conversation;
}

export async function fetchConversation(id) {
  return requestJson(`/api/conversations/${id}`);
}

export async function renameConversation(id, title) {
  const data = await requestJson(`/api/conversations/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  return data.conversation;
}

export async function deleteConversation(id) {
  return requestJson(`/api/conversations/${id}`, {
    method: "DELETE",
  });
}

/**
 * Streams a chat response over POST /api/chat/stream using Fetch + ReadableStream SSE parsing.
 */
export async function streamQuestion({
  question,
  documentIds,
  conversationId,
  skipUserInsert = false,
  mode = "fast",
  signal,
  onSources,
  onToken,
  onDone,
}) {
  let response;
  try {
    response = await fetch("/api/chat/stream", {
      method: "POST",
      headers: withAccessKeyHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ question, documentIds, conversationId, skipUserInsert, mode }),
      signal,
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new ApiError("Could not reach the Alpha server. Make sure the backend is running.", 0);
  }

  if (!response.ok) {
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    const message = body?.error || `Request failed with status ${response.status}.`;
    if (response.status === 401) {
      notifyAuthRequired(message);
    }
    throw new ApiError(message, response.status, body);
  }

  if (!response.body) {
    throw new ApiError("Streaming is not supported by this browser.", 500);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const processFrame = (rawFrame) => {
    const lines = rawFrame.split(/\r?\n/);
    let eventName = "message";
    const dataLines = [];

    for (const line of lines) {
      if (!line || line.startsWith(":")) continue; // Ignore keep-alive ": ping" comments
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (dataLines.length === 0) return;
    let payload;
    try {
      payload = JSON.parse(dataLines.join("\n"));
    } catch {
      throw new ApiError("Received a malformed stream response from the server.", 502);
    }

    if (eventName === "sources" && onSources) {
      onSources(payload);
    } else if (eventName === "token" && onToken) {
      onToken(payload.text || "");
    } else if (eventName === "done" && onDone) {
      onDone(payload);
    } else if (eventName === "error") {
      throw new ApiError(payload.error || "Stream error occurred.", 500, payload);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() ?? "";

    for (const frame of frames) {
      if (frame.trim()) processFrame(frame);
    }
  }

  if (buffer.trim()) {
    processFrame(buffer);
  }
}
