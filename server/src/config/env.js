const REQUIRED_VARS = [
  "DATABASE_URL",
  "GEMINI_API_KEY",
  "EMBEDDING_MODEL",
  "LLM_MODEL",
  "PORT",
];

const DEFAULT_SIMILARITY_THRESHOLD = 0.58;
const DEFAULT_CHUNK_SIZE = 800;
const DEFAULT_CHUNK_OVERLAP = 120;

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

  const chunkSize = process.env.CHUNK_SIZE?.trim()
    ? Number(process.env.CHUNK_SIZE)
    : DEFAULT_CHUNK_SIZE;
  const chunkOverlap = process.env.CHUNK_OVERLAP?.trim()
    ? Number(process.env.CHUNK_OVERLAP)
    : DEFAULT_CHUNK_OVERLAP;

  if (!Number.isInteger(chunkSize) || chunkSize < 100) {
    throw new Error("Environment variable CHUNK_SIZE must be an integer >= 100.");
  }
  if (!Number.isInteger(chunkOverlap) || chunkOverlap < 0 || chunkOverlap >= chunkSize) {
    throw new Error("Environment variable CHUNK_OVERLAP must be an integer >= 0 and < CHUNK_SIZE.");
  }

  return Object.freeze({
    port,
    databaseUrl: process.env.DATABASE_URL.trim(),
    geminiApiKey: process.env.GEMINI_API_KEY.trim(),
    embeddingModel: process.env.EMBEDDING_MODEL.trim(),
    llmModel: process.env.LLM_MODEL.trim(),
    similarityThreshold,
    chunkSize,
    chunkOverlap,
  });
}

export const env = loadEnv();
