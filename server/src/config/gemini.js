import { GoogleGenAI } from "@google/genai";

let cachedClient = null;

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

/**
 * Runs a Gemini SDK call with backoff on 429 rate limits and clear errors for key/model issues.
 */
export async function withGeminiRetry(fn, { envVarName, modelName, maxRetries = 4 } = {}) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const { status, message } = parseGeminiError(err);

      // Never retry invalid credentials; stop immediately with a safe message.
      if (isInvalidKeyError(status, message)) {
        throw new Error(
          "Gemini API rejected GEMINI_API_KEY in server/.env as invalid. Please check your key and stop."
        );
      }

      if (isModelNotFoundError(status, message)) {
        throw new Error(
          `Model "${modelName}" was not found or may be retired. Update ${envVarName} in server/.env.`
        );
      }

      if (isRateLimitError(status, message) && attempt < maxRetries) {
        const delayMs = 2000 * Math.pow(2, attempt);
        console.warn(`rate limited, retrying in ${delayMs / 1000}s...`);
        await sleep(delayMs);
        continue;
      }

      // Surface only the concise reason so secrets or request configs are never leaked.
      throw new Error(`Gemini API request failed (${status ?? "error"}): ${message.split("\n")[0]}`);
    }
  }
}
