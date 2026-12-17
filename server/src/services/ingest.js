import crypto from "node:crypto";
import path from "node:path";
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

const MAX_FILENAME_LENGTH = 180;

/**
 * Strips path segments and control characters and caps length while preserving the extension.
 */
export function sanitizeFilename(rawName) {
  const normalized = String(rawName || "document").replaceAll("\\", "/");
  const base = path.posix.basename(normalized).replace(/[\x00-\x1f\x7f]/g, "").trim();
  const clean = base && base !== "." && base !== ".." ? base : "document";

  if (clean.length <= MAX_FILENAME_LENGTH) {
    return clean;
  }

  const ext = path.posix.extname(clean);
  const stem = clean.slice(0, clean.length - ext.length);
  const maxStemLength = Math.max(1, MAX_FILENAME_LENGTH - ext.length);
  return `${stem.slice(0, maxStemLength)}${ext}`;
}

/**
 * Full document ingestion pipeline:
 * hash -> duplicate check -> parse -> chunk -> embed -> single DB transaction.
 * If parsing or embedding fails, nothing is written to PostgreSQL.
 */
export async function ingestDocument(file, { abortSignal = null } = {}) {
  if (!file?.buffer || file.buffer.length === 0) {
    throw createHttpError(400, "Uploaded file is empty.");
  }

  const safeFilename = sanitizeFilename(file.originalname);
  const contentHash = hashBuffer(file.buffer);
  const existing = await findDocumentByHash(contentHash);
  if (existing) {
    throw createHttpError(409, "This document has already been uploaded.", {
      existingDocumentId: existing.id,
    });
  }

  const pages = await parseDocument({
    buffer: file.buffer,
    filename: safeFilename,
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

  await ensureEmbedBudgetAvailable(chunks.length);

  const vectors = await embedDocuments(
    chunks.map((c) => c.text),
    { abortSignal }
  );
  const chunksWithEmbeddings = chunks.map((chunk, index) => ({
    chunkIndex: chunk.chunkIndex,
    pageNumber: chunk.pageNumber,
    content: chunk.text,
    embedding: vectors[index],
  }));

  try {
    return await saveDocumentWithChunks(
      {
        filename: safeFilename,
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
