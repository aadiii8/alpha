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
    response = await fetch(url, options);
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
    const message =
      body?.error ||
      `Request failed with status ${response.status}.`;
    throw new ApiError(message, response.status, body);
  }

  return body;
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

export async function askQuestion({ question, documentIds }) {
  return requestJson("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, documentIds }),
  });
}
