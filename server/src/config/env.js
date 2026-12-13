const REQUIRED_VARS = [
  "DATABASE_URL",
  "GEMINI_API_KEY",
  "EMBEDDING_MODEL",
  "LLM_MODEL",
  "PORT",
];

/**
 * Validates required environment variables at startup without ever printing their values.
 */
export function loadEnv() {
  const missing = REQUIRED_VARS.filter((name) => !process.env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s) in server/.env: ${missing.join(", ")}`
    );
  }

  const port = Number(process.env.PORT);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error("Environment variable PORT must be a positive integer.");
  }

  return Object.freeze({
    port,
    databaseUrl: process.env.DATABASE_URL.trim(),
    geminiApiKey: process.env.GEMINI_API_KEY.trim(),
    embeddingModel: process.env.EMBEDDING_MODEL.trim(),
    llmModel: process.env.LLM_MODEL.trim(),
  });
}

export const env = loadEnv();
