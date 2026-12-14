import { embedQuery } from "./embedder.js";
import { searchChunks } from "../db/queries.js";

const DEFAULT_THRESHOLD = 0.58;

function getDefaultThreshold() {
  const raw = process.env.SIMILARITY_THRESHOLD?.trim();
  if (!raw) return DEFAULT_THRESHOLD;
  const parsed = Number(raw);
  return Number.isNaN(parsed) ? DEFAULT_THRESHOLD : parsed;
}

/**
 * Computes cosine similarity between two numeric vectors by hand.
 * Cosine similarity = (A . B) / (||A|| * ||B||), returning a value in [-1, 1].
 */
export function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length === 0 || vecA.length !== vecB.length) {
    throw new Error("Vectors must be non-empty arrays of equal length.");
  }

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }

  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  if (denominator === 0) return 0;

  return dotProduct / denominator;
}

/**
 * Ranks in-memory chunks against queryEmbedding and returns the top-k (used by POC CLI).
 */
export function retrieveTopK(queryEmbedding, chunks, k = 4) {
  if (!chunks?.length) return [];

  const scored = chunks.map((chunk) => ({
    text: chunk.text,
    pageNumber: chunk.pageNumber,
    chunkIndex: chunk.chunkIndex,
    score: cosineSimilarity(queryEmbedding, chunk.embedding),
  }));

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, k);
}

/**
 * Embeds the user's question, queries Neon pgvector via cosine distance (<=>),
 * and filters out chunks below the similarity threshold to prevent weak-context hallucinations.
 */
export async function retrieveContext(
  question,
  { k = 5, documentIds = null, minScore = getDefaultThreshold() } = {}
) {
  const queryEmbedding = await embedQuery(question);
  const rows = await searchChunks(queryEmbedding, k, documentIds);

  const normalized = rows.map((row) => ({
    id: Number(row.id),
    documentId: Number(row.documentId),
    filename: row.filename,
    pageNumber: Number(row.pageNumber),
    page_number: Number(row.pageNumber),
    chunkIndex: Number(row.chunkIndex),
    chunk_index: Number(row.chunkIndex),
    content: row.content,
    similarity: Number(row.similarity),
  }));

  const topScore = normalized.length > 0 ? normalized[0].similarity : 0;
  const chunks = normalized.filter((chunk) => chunk.similarity >= minScore);

  return {
    chunks,
    topScore,
    threshold: minScore,
  };
}
