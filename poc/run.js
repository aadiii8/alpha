import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parsePdf } from "../server/src/services/parser.js";
import { chunkPages } from "../server/src/services/chunker.js";
import { embedDocuments, embedQuery, getEmbeddingConfig } from "../server/src/services/embedder.js";
import { retrieveTopK } from "../server/src/services/retriever.js";
import { generateAnswer } from "../server/src/services/llm.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const CACHE_DIR = path.join(__dirname, ".cache");

/**
 * Loads environment variables from server/.env without logging any values.
 */
async function loadServerEnv() {
  const envPath = path.join(ROOT_DIR, "server", ".env");
  try {
    await fs.access(envPath);
    process.loadEnvFile(envPath);
  } catch {
    // Allow running if variables were already supplied by the shell environment.
  }
}

async function hashFile(filePath) {
  const buffer = await fs.readFile(filePath);
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function getCachePath(pdfPath) {
  const baseName = path.basename(pdfPath, path.extname(pdfPath)).replace(/[^a-zA-Z0-9._-]/g, "_");
  return path.join(CACHE_DIR, `${baseName}.json`);
}

/**
 * Reads cached chunks + embeddings only when model, dimension, and PDF content hash all match.
 */
async function loadValidCache(cachePath, { model, dimension, pdfHash }) {
  try {
    const raw = await fs.readFile(cachePath, "utf8");
    const cached = JSON.parse(raw);

    const isMatch =
      cached.model === model &&
      cached.dimension === dimension &&
      cached.pdfHash === pdfHash &&
      Array.isArray(cached.chunks) &&
      cached.chunks.length > 0;

    return isMatch ? cached : null;
  } catch {
    return null;
  }
}

async function saveCache(cachePath, payload) {
  await fs.mkdir(CACHE_DIR, { recursive: true });
  await fs.writeFile(cachePath, JSON.stringify(payload, null, 2), "utf8");
}

async function main() {
  const [, , rawPdfPath, ...questionParts] = process.argv;
  const question = questionParts.join(" ").trim();

  if (!rawPdfPath || !question) {
    console.error('Usage: node poc/run.js <path-to-pdf> "<question>"');
    process.exit(1);
  }

  await loadServerEnv();

  const pdfPath = path.resolve(rawPdfPath);
  try {
    await fs.access(pdfPath);
  } catch {
    console.error(`PDF file not found: ${pdfPath}`);
    process.exit(1);
  }

  const { model, dimension } = getEmbeddingConfig();
  const pdfHash = await hashFile(pdfPath);
  const cachePath = getCachePath(pdfPath);

  let pageCount = 0;
  let embeddedChunks = null;
  let usedCache = false;

  const cached = await loadValidCache(cachePath, { model, dimension, pdfHash });
  if (cached) {
    pageCount = cached.pageCount;
    embeddedChunks = cached.chunks;
    usedCache = true;
  } else {
    const pages = await parsePdf(pdfPath);
    pageCount = pages.length;

    const hasText = pages.some((page) => page.text.trim().length > 0);
    if (!hasText) {
      console.warn("Warning: no extractable text found in this PDF (it may be scanned or image-only).");
      return;
    }

    const chunks = chunkPages(pages);
    if (chunks.length === 0) {
      console.warn("Warning: no extractable text found in this PDF.");
      return;
    }

    const vectors = await embedDocuments(chunks.map((c) => c.text));
    embeddedChunks = chunks.map((chunk, index) => ({
      ...chunk,
      embedding: vectors[index],
    }));

    await saveCache(cachePath, {
      model,
      dimension,
      pdfHash,
      pageCount,
      chunks: embeddedChunks,
    });
  }

  const queryEmbedding = await embedQuery(question);
  const topChunks = retrieveTopK(queryEmbedding, embeddedChunks, 4);
  const answer = await generateAnswer(question, topChunks);

  console.log("=== Alpha POC Summary ===");
  console.log(`PDF: ${path.basename(pdfPath)}`);
  console.log(`Pages: ${pageCount}`);
  console.log(`Chunks: ${embeddedChunks.length} (${usedCache ? "loaded from cache" : "newly embedded"})`);
  console.log("");
  console.log("=== Top-K Retrieved Chunks ===");
  topChunks.forEach((chunk, index) => {
    const preview = chunk.text.replace(/\s+/g, " ").trim();
    console.log(`\n[${index + 1}] Score: ${chunk.score.toFixed(4)} | Page: ${chunk.pageNumber} | Chunk #${chunk.chunkIndex}`);
    console.log(preview);
  });
  console.log("\n=== Answer ===");
  console.log(answer);
}

main().catch((err) => {
  // Print only the sanitized error message so secrets or request configs are never exposed.
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
