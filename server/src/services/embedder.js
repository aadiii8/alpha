import { getGeminiClient, sleep, withGeminiRetry } from "../config/gemini.js";

export const EMBEDDING_DIMENSION = 768;
const BATCH_SIZE = 25;
const BATCH_DELAY_MS = 300;

function getEmbeddingModel() {
  const model = process.env.EMBEDDING_MODEL?.trim();
  if (!model) {
    throw new Error("Missing EMBEDDING_MODEL in server/.env.");
  }
  return model;
}

const geminiEmbedder = {
  async embedBatch(texts, taskType) {
    const client = getGeminiClient();
    const model = getEmbeddingModel();

    const response = await withGeminiRetry(
      () =>
        client.models.embedContent({
          model,
          contents: texts,
          config: {
            taskType,
            outputDimensionality: EMBEDDING_DIMENSION,
          },
        }),
      { envVarName: "EMBEDDING_MODEL", modelName: model }
    );

    const embeddings = response?.embeddings ?? [];
    if (embeddings.length !== texts.length) {
      throw new Error(`Expected ${texts.length} embeddings, received ${embeddings.length}.`);
    }
    return embeddings.map((item) => item.values);
  },
};

export function getEmbeddingConfig() {
  return {
    model: getEmbeddingModel(),
    dimension: EMBEDDING_DIMENSION,
  };
}

/**
 * Generates 768-dimensional embeddings for document chunks in small rate-limit-friendly batches.
 */
export async function embedDocuments(texts) {
  if (!texts.length) return [];

  const vectors = [];
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const batch = texts.slice(i, i + BATCH_SIZE);
    const batchVectors = await geminiEmbedder.embedBatch(batch, "RETRIEVAL_DOCUMENT");
    vectors.push(...batchVectors);
    console.log(`embedded ${vectors.length}/${texts.length} chunks`);

    // Pause briefly between batches so free-tier RPM/TPM limits are respected.
    if (i + BATCH_SIZE < texts.length) {
      await sleep(BATCH_DELAY_MS);
    }
  }

  return vectors;
}

/**
 * Generates a 768-dimensional embedding optimized for search queries.
 */
export async function embedQuery(text) {
  const [vector] = await geminiEmbedder.embedBatch([text], "RETRIEVAL_QUERY");
  return vector;
}
