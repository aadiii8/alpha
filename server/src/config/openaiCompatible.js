const DEFAULT_GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const DEFAULT_NVIDIA_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const DEFAULT_OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
export const DEFAULT_GROQ_MODEL = "llama-3.1-8b-instant";
export const DEFAULT_NVIDIA_MODEL = "google/gemma-3-12b-it";
export const DEFAULT_OPENROUTER_MODEL = "openrouter/free";

const OPTIONAL_PROVIDER_SPECS = [
  {
    id: "groq",
    name: "Groq",
    keyEnv: "GROQ_API_KEY",
    urlEnv: "GROQ_BASE_URL",
    modelEnv: "GROQ_MODEL",
    defaultUrl: DEFAULT_GROQ_URL,
    defaultModel: DEFAULT_GROQ_MODEL,
  },
  {
    id: "nvidia",
    name: "NVIDIA NIM",
    keyEnv: "NVIDIA_API_KEY",
    urlEnv: "NVIDIA_BASE_URL",
    modelEnv: "NVIDIA_MODEL",
    defaultUrl: DEFAULT_NVIDIA_URL,
    defaultModel: DEFAULT_NVIDIA_MODEL,
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    keyEnv: "OPENROUTER_API_KEY",
    urlEnv: "OPENROUTER_BASE_URL",
    modelEnv: "OPENROUTER_MODEL",
    defaultUrl: DEFAULT_OPENROUTER_URL,
    defaultModel: DEFAULT_OPENROUTER_MODEL,
    extraHeaders: { "X-Title": "Alpha RAG Knowledge Assistant" },
  },
];

function buildCombinedSignal(timeoutMs, abortSignal) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return abortSignal ? AbortSignal.any([abortSignal, timeoutSignal]) : timeoutSignal;
}

function createProviderError(providerName, status, detail) {
  const err = new Error(`${providerName} request failed (${status}): ${detail}`);
  err.status = status === 429 ? 429 : status >= 500 ? status : 502;
  err.expose = true;
  return err;
}

async function readSafeErrorDetail(res) {
  try {
    const body = await res.json();
    const msg = body?.error?.message || body?.message || res.statusText || "Unknown error";
    return String(msg).split("\n")[0].slice(0, 180);
  } catch {
    return res.statusText || "Unknown error";
  }
}

function normalizeAbortOrTimeoutError(err, abortSignal, providerName) {
  if (abortSignal?.aborted) {
    const abortErr = new Error("Request aborted by client.");
    abortErr.name = "AbortError";
    return abortErr;
  }
  if (err?.name === "TimeoutError" || err?.name === "AbortError") {
    const timeoutErr = new Error(`${providerName} timed out.`);
    timeoutErr.status = 504;
    timeoutErr.expose = true;
    return timeoutErr;
  }
  return err;
}

/**
 * Returns configured optional OpenAI-compatible fallback providers in priority order.
 * Providers without an API key are skipped cleanly so the app starts with Gemini alone.
 */
export function getOptionalFallbackProviders() {
  const providers = [];

  for (const spec of OPTIONAL_PROVIDER_SPECS) {
    const apiKey = process.env[spec.keyEnv]?.trim();
    if (!apiKey) continue;

    providers.push({
      id: spec.id,
      name: spec.name,
      endpoint: process.env[spec.urlEnv]?.trim() || spec.defaultUrl,
      apiKey,
      model: process.env[spec.modelEnv]?.trim() || spec.defaultModel,
      ...(spec.extraHeaders ? { extraHeaders: spec.extraHeaders } : {}),
    });
  }

  return providers;
}

async function openChatCompletionRequest(
  provider,
  prompt,
  { temperature = 0.2, stream = false, timeoutMs = 60_000, abortSignal = null } = {}
) {
  const signal = buildCombinedSignal(timeoutMs, abortSignal);
  try {
    const res = await fetch(provider.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${provider.apiKey}`,
        ...(provider.extraHeaders || {}),
      },
      body: JSON.stringify({
        model: provider.model,
        messages: [{ role: "user", content: prompt }],
        temperature,
        stream,
      }),
      signal,
    });

    if (!res.ok) {
      const detail = await readSafeErrorDetail(res);
      throw createProviderError(provider.name, res.status, detail);
    }
    return res;
  } catch (err) {
    throw normalizeAbortOrTimeoutError(err, abortSignal, provider.name);
  }
}

/**
 * Generates a full text completion from an OpenAI-compatible provider (Groq / OpenRouter).
 */
export async function generateOpenAiCompatible(provider, prompt, options = {}) {
  const res = await openChatCompletionRequest(provider, prompt, { ...options, stream: false });
  const data = await res.json();
  return data?.choices?.[0]?.message?.content?.trim() || "";
}

/**
 * Streams delta tokens from an OpenAI-compatible SSE endpoint without leaking auth headers.
 */
export async function streamOpenAiCompatible(provider, prompt, options = {}) {
  const { onToken, abortSignal = null } = options;
  const res = await openChatCompletionRequest(provider, prompt, { ...options, stream: true });
  if (!res.body) {
    throw new Error(`${provider.name} returned an empty stream body.`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";

  try {
    while (true) {
      if (abortSignal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith("data:")) continue;

        const payload = trimmed.slice(5).trim();
        if (payload === "[DONE]") {
          return fullText.trim();
        }

        let parsed;
        try {
          parsed = JSON.parse(payload);
        } catch {
          continue;
        }

        const delta = parsed?.choices?.[0]?.delta?.content;
        if (typeof delta === "string" && delta.length > 0) {
          fullText += delta;
          if (onToken) onToken(delta);
        }
      }
    }

    const trailing = buffer.trim();
    if (trailing && trailing.startsWith("data:")) {
      const payload = trailing.slice(5).trim();
      if (payload && payload !== "[DONE]") {
        try {
          const parsed = JSON.parse(payload);
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (typeof delta === "string" && delta.length > 0) {
            fullText += delta;
            if (onToken) onToken(delta);
          }
        } catch {
          // Ignore incomplete trailing JSON fragment.
        }
      }
    }
  } catch (err) {
    throw normalizeAbortOrTimeoutError(err, abortSignal, provider.name);
  } finally {
    reader.releaseLock();
  }

  return fullText.trim();
}
