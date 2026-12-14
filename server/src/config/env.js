const REQUIRED_VARS = [
  "DATABASE_URL",
  "GEMINI_API_KEY",
  "EMBEDDING_MODEL",
  "LLM_MODEL",
  "PORT",
];

const DEFAULT_SIMILARITY_THRESHOLD = 0.58;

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

  const rawThreshold = process.env.SIMILARITY_THRESHOLD?.trim();
  const similarityThreshold = rawThreshold
    ? Number(rawThreshold)
    : DEFAULT_SIMILARITY_THRESHOLD;

  if (Number.isNaN(similarityThreshold) || similarityThreshold < 0 || similarityThreshold > 1) {
    throw new Error("Environment variable SIMILARITY_THRESHOLD must be a number between 0 and 1.");
  }

  return Object.freeze({
    port,
    databaseUrl: process.env.DATABASE_URL.trim(),
    geminiApiKey: process.env.GEMINI_API_KEY.trim(),
    embeddingModel: process.env.EMBEDDING_MODEL.trim(),
    llmModel: process.env.LLM_MODEL.trim(),
    similarityThreshold,
  });
}

export const env = loadEnv();
