import { GoogleGenAI } from "@google/genai";

let cachedClient = null;

export function sleep(ms, abortSignal = null) {
  if (!abortSignal) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  if (abortSignal.aborted) {
    const abortErr = new Error("Request aborted by client.");
    abortErr.name = "AbortError";
    return Promise.reject(abortErr);
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      const abortErr = new Error("Request aborted by client.");
      abortErr.name = "AbortError";
      reject(abortErr);
    };
    const timer = setTimeout(() => {
      abortSignal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    abortSignal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Lazily creates a single GoogleGenAI client using GEMINI_API_KEY from environment variables.
 */
export function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("Missing GEMINI_API_KEY in server/.env.");
  }

  if (!cachedClient) {
    cachedClient = new GoogleGenAI({ apiKey });
  }
  return cachedClient;
}

/**
 * Extracts HTTP status and short message without printing request configs or API keys.
 */
function parseGeminiError(err) {
  const status = err?.status ?? err?.code ?? null;
  const message = typeof err?.message === "string" ? err.message : "Unknown API error";
  return { status, message };
}

function isInvalidKeyError(status, message) {
  const lower = message.toLowerCase();
  return (
    lower.includes("api_key_invalid") ||
    lower.includes("api key not valid") ||
    lower.includes("invalid api key") ||
    status === 401 ||
    status === 403
  );
}

function isModelNotFoundError(status, message) {
  const lower = message.toLowerCase();
  return (
    status === 404 ||
    lower.includes("not_found") ||
    (lower.includes("model") &&
      (lower.includes("not found") ||
        lower.includes("retired") ||
        lower.includes("deprecated") ||
        lower.includes("not supported")))
  );
}

function isRateLimitError(status, message) {
  const lower = message.toLowerCase();
  return (
    status === 429 ||
    lower.includes("429") ||
    lower.includes("resource_exhausted") ||
    lower.includes("rate limit") ||
    lower.includes("quota")
  );
}

function isDailyQuotaError(message) {
  const lower = message.toLowerCase();
  return (
    lower.includes("perday") ||
    lower.includes("per day") ||
    lower.includes("requestsperday") ||
    lower.includes("embed_content_free_tier_requests")
  );
}

function isTimeoutError(err, status, message) {
  if (err?.name === "AbortError" || err?.code === 20 || status === 504) {
    return true;
  }
  const lower = message.toLowerCase();
  return (
    lower.includes("aborted") ||
    lower.includes("deadline_exceeded") ||
    lower.includes("timed out") ||
    lower.includes("timeout")
  );
}

function isTransientServiceError(status, message) {
  const lower = message.toLowerCase();
  return (
    status === 503 ||
    lower.includes("503") ||
    lower.includes("unavailable") ||
    lower.includes("high demand")
  );
}

/**
 * Runs a Gemini SDK call with backoff on 429 rate limits and clear errors for key/model issues.
 */
export async function withGeminiRetry(
  fn,
  { envVarName, modelName, maxRetries = 5, abortSignal = null } = {}
) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (abortSignal?.aborted) {
      const abortErr = new Error("Request aborted by client.");
      abortErr.name = "AbortError";
      throw abortErr;
    }

    try {
      return await fn();
    } catch (err) {
      if (abortSignal?.aborted) {
        const abortErr = new Error("Request aborted by client.");
        abortErr.name = "AbortError";
        throw abortErr;
      }

      const { status, message } = parseGeminiError(err);

      // Never retry invalid credentials; stop immediately with a safe message.
      if (isInvalidKeyError(status, message)) {
        const errOut = new Error(
          "Gemini API rejected GEMINI_API_KEY in server/.env as invalid. Please check your key and stop."
        );
        errOut.status = 502;
        errOut.expose = true;
        throw errOut;
      }

      if (isModelNotFoundError(status, message)) {
        const errOut = new Error(
          `Model "${modelName}" was not found or may be retired. Update ${envVarName} in server/.env.`
        );
        errOut.status = 502;
        errOut.expose = true;
        throw errOut;
      }

      // Fail fast on per-request timeout so the chat endpoint never hangs across retries.
      if (isTimeoutError(err, status, message)) {
        const errOut = new Error("The model is taking too long, please try again");
        errOut.status = 504;
        errOut.expose = true;
        throw errOut;
      }

      if (isRateLimitError(status, message) || isTransientServiceError(status, message)) {
        const is429 = isRateLimitError(status, message);
        if (is429 && isDailyQuotaError(message)) {
          const retryMatch = message.match(/Please retry in ([^.\n"]+)/i);
          const retryNote = retryMatch ? ` Retry-After: ${retryMatch[1]}.` : "";
          const errOut = new Error(
            `Daily free-tier quota exceeded (1,000 requests/day).${retryNote} Stopping cleanly without retrying.`
          );
          errOut.status = 429;
          errOut.isDailyQuota = true;
          errOut.expose = true;
          throw errOut;
        }
        if (attempt < maxRetries) {
          const delayMs = 2000 * Math.pow(2, attempt);
          console.warn(
            `${is429 ? "rate limited" : "temporary 503 unavailable"}, retrying in ${delayMs / 1000}s...`
          );
          await sleep(delayMs, abortSignal);
          continue;
        }
        const errOut = new Error(
          is429
            ? "AI service rate limit exceeded. Please try again shortly."
            : "AI service is temporarily overloaded (503). Please try again shortly."
        );
        errOut.status = is429 ? 429 : 503;
        errOut.expose = true;
        throw errOut;
      }

      // Surface only the concise reason so secrets or request configs are never leaked.
      const errOut = new Error(
        `Gemini API request failed (${status ?? "error"}): ${message.split("\n")[0]}`
      );
      errOut.status = 502;
      errOut.expose = true;
      throw errOut;
    }
  }
}
