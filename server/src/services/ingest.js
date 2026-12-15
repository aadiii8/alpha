import crypto from "node:crypto";
import { env } from "../config/env.js";
import { parseDocument } from "./parser.js";
import { chunkPages } from "./chunker.js";
import { embedDocuments } from "./embedder.js";
import { ensureEmbedBudgetAvailable } from "./quota.js";
import {
  findDocumentByHash,
  getTotalChunkCount,
  saveDocumentWithChunks,
} from "../db/queries.js";

function createHttpError(status, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  Object.assign(err, extra);
  return err;
}

function hashBuffer(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

/**
 * Full document ingestion pipeline:
 * hash -> duplicate check -> parse -> chunk -> embed -> single DB transaction.
 * If parsing or embedding fails, nothing is written to PostgreSQL.
 */
export async function ingestDocument(file) {
  if (!file?.buffer || file.buffer.length === 0) {
    throw createHttpError(400, "Uploaded file is empty.");
  }

  const contentHash = hashBuffer(file.buffer);
  const existing = await findDocumentByHash(contentHash);
  if (existing) {
    throw createHttpError(409, "This document has already been uploaded.", {
      existingDocumentId: existing.id,
    });
  }

  const pages = await parseDocument({
    buffer: file.buffer,
    filename: file.originalname,
    mimeType: file.mimetype,
  });

  const hasText = pages.some((page) => page.text.trim().length > 0);
  if (!hasText) {
    throw createHttpError(
      422,
      "No extractable text found in this document (scanned or image-only PDFs are not supported)."
    );
  }

  const chunks = chunkPages(pages);
  if (chunks.length === 0) {
    throw createHttpError(422, "No text chunks could be extracted from this document.");
  }

  const totalChunks = await getTotalChunkCount();
  if (totalChunks + chunks.length > env.maxTotalChunks) {
    throw createHttpError(
      422,
      `Storage limit reached (${totalChunks}/${env.maxTotalChunks} chunks stored). Delete an older document before uploading more.`
    );
  }

  ensureEmbedBudgetAvailable(chunks.length);

  const vectors = await embedDocuments(chunks.map((c) => c.text));
  const chunksWithEmbeddings = chunks.map((chunk, index) => ({
    chunkIndex: chunk.chunkIndex,
    pageNumber: chunk.pageNumber,
    content: chunk.text,
    embedding: vectors[index],
  }));

  try {
    return await saveDocumentWithChunks(
      {
        filename: file.originalname,
        mimeType: file.mimetype || "application/octet-stream",
        contentHash,
        pageCount: pages.length,
        chunkCount: chunks.length,
      },
      chunksWithEmbeddings
    );
  } catch (err) {
    // Handle rare concurrent duplicate uploads hitting the unique hash index.
    if (err.code === "23505") {
      const concurrentExisting = await findDocumentByHash(contentHash);
      throw createHttpError(409, "This document has already been uploaded.", {
        existingDocumentId: concurrentExisting?.id ?? null,
      });
    }
    throw err;
  }
}
