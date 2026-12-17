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
const DEFAULT_RATE_LIMIT_GENERAL_MAX = 100;
const DEFAULT_RATE_LIMIT_CHAT_MAX = 20;
const DEFAULT_RATE_LIMIT_UPLOAD_MAX = 5;
const DEFAULT_DAILY_CHAT_LIMIT = 200;
const DEFAULT_DAILY_EMBED_BUDGET = 600;
const DEFAULT_MAX_TOTAL_CHUNKS = 3000;

function parsePositiveInt(name, fallback) {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Environment variable ${name} must be a positive integer.`);
  }
  return parsed;
}

function parseOptionalBoolean(name) {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return null;
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw new Error(`Environment variable ${name} must be 'true' or 'false' when set.`);
}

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

  const chunkSize = parsePositiveInt("CHUNK_SIZE", DEFAULT_CHUNK_SIZE);
  if (chunkSize < 100) {
    throw new Error("Environment variable CHUNK_SIZE must be an integer >= 100.");
  }

  const rawOverlap = process.env.CHUNK_OVERLAP?.trim();
  const chunkOverlap = rawOverlap ? Number(rawOverlap) : DEFAULT_CHUNK_OVERLAP;
  if (!Number.isInteger(chunkOverlap) || chunkOverlap < 0 || chunkOverlap >= chunkSize) {
    throw new Error("Environment variable CHUNK_OVERLAP must be an integer >= 0 and < CHUNK_SIZE.");
  }

  const nodeEnv = process.env.NODE_ENV?.trim() || "development";
  const accessKey = process.env.ACCESS_KEY?.trim() || null;
  const neonDatabaseUrl = process.env.NEON_DATABASE_URL?.trim() || null;
  const databaseSsl = parseOptionalBoolean("DATABASE_SSL");
  const geminiModel = process.env.LLM_MODEL.trim();
  const qualityLlmModel = process.env.QUALITY_LLM_MODEL?.trim() || "gemini-3.8-flash";
  const groqApiKey = process.env.GROQ_API_KEY?.trim() || null;
  const groqModel = process.env.GROQ_MODEL?.trim() || "llama-3.1-8b-instant";
  const nvidiaApiKey = process.env.NVIDIA_API_KEY?.trim() || null;
  const nvidiaModel = process.env.NVIDIA_MODEL?.trim() || "google/gemma-3-12b-it";
  const openrouterApiKey = process.env.OPENROUTER_API_KEY?.trim() || null;
  const openrouterModel = process.env.OPENROUTER_MODEL?.trim() || "openrouter/free";

  return Object.freeze({
    nodeEnv,
    isProduction: nodeEnv === "production",
    port,
    accessKey,
    databaseUrl: process.env.DATABASE_URL.trim(),
    neonDatabaseUrl,
    databaseSsl,
    geminiApiKey: process.env.GEMINI_API_KEY.trim(),
    embeddingModel: process.env.EMBEDDING_MODEL.trim(),
    llmModel: geminiModel,
    qualityLlmModel,
    groqApiKey,
    groqModel,
    nvidiaApiKey,
    nvidiaModel,
    openrouterApiKey,
    openrouterModel,
    similarityThreshold,
    chunkSize,
    chunkOverlap,
    rateLimitGeneralMax: parsePositiveInt("RATE_LIMIT_GENERAL_MAX", DEFAULT_RATE_LIMIT_GENERAL_MAX),
    rateLimitChatMax: parsePositiveInt("RATE_LIMIT_CHAT_MAX", DEFAULT_RATE_LIMIT_CHAT_MAX),
    rateLimitUploadMax: parsePositiveInt("RATE_LIMIT_UPLOAD_MAX", DEFAULT_RATE_LIMIT_UPLOAD_MAX),
    dailyChatLimit: parsePositiveInt("DAILY_CHAT_LIMIT", DEFAULT_DAILY_CHAT_LIMIT),
    dailyEmbedBudget: parsePositiveInt("DAILY_EMBED_BUDGET", DEFAULT_DAILY_EMBED_BUDGET),
    maxTotalChunks: parsePositiveInt("MAX_TOTAL_CHUNKS", DEFAULT_MAX_TOTAL_CHUNKS),
  });
}

export const env = loadEnv();
