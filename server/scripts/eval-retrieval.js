import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parsePdf } from "../src/services/parser.js";
import { chunkPages } from "../src/services/chunker.js";
import {
  embedDocuments,
  embedQuery,
  getEmbeddingConfig,
  getEmbeddingRequestCount,
} from "../src/services/embedder.js";
import { cosineSimilarity } from "../src/services/retriever.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..", "..");
const CACHE_DIR = path.join(ROOT_DIR, "eval", ".cache");
const RESULTS_DIR = path.join(ROOT_DIR, "docs", "eval-results");
const EVAL_SET_PATH = path.join(ROOT_DIR, "docs", "eval-set.json");

const EVAL_DOCS = [
  { filename: "ai_conversation_export.pdf", path: "D:/vibecoding/test-docs/ai_conversation_export.pdf" },
  { filename: "2005.11401_rag.pdf", path: "D:/vibecoding/test-docs/2005.11401_rag.pdf" },
  { filename: "1706.03762_attention.pdf", path: "D:/vibecoding/test-docs/1706.03762_attention.pdf" },
];

const CHUNK_CONFIGS = [
  { chunkSize: 400, overlap: 60 },
  { chunkSize: 800, overlap: 120 },
  { chunkSize: 1200, overlap: 180 },
];

const QUERY_DELAY_MS = 250;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function hashFile(filePath) {
  const buf = await fs.readFile(filePath);
  return crypto.createHash("sha256").update(buf).digest("hex");
}

async function readJsonIfExists(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

async function getEmbeddedChunksForConfig(doc, pages, pdfHash, { chunkSize, overlap }, embedConfig) {
  const safeName = doc.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  const cachePath = path.join(CACHE_DIR, `chunks_${safeName}_${chunkSize}_${overlap}.json`);
  const cached = await readJsonIfExists(cachePath);

  if (
    cached &&
    cached.model === embedConfig.model &&
    cached.dimension === embedConfig.dimension &&
    cached.pdfHash === pdfHash &&
    cached.chunkSize === chunkSize &&
    cached.overlap === overlap &&
    Array.isArray(cached.chunks)
  ) {
    return cached.chunks;
  }

  throw new Error(
    `Missing cached embeddings for ${doc.filename} (${chunkSize}/${overlap}). Refusing to make live embedding calls in cache-only mode.`
  );
}

async function getEmbeddedQueries(questions, embedConfig) {
  const cachePath = path.join(CACHE_DIR, `queries_${embedConfig.model}_${embedConfig.dimension}.json`);
  const cached = (await readJsonIfExists(cachePath)) || { vectors: {} };
  const vectors = { ...(cached.vectors || {}) };

  const missing = questions.filter((item) => !vectors[item.id]).map((item) => item.id);
  if (missing.length > 0) {
    throw new Error(
      `Missing cached query vectors for: ${missing.join(", ")}. Refusing to make live embedding calls.`
    );
  }

  return vectors;
}

function isChunkHit(chunk, questionItem) {
  const lower = chunk.text.toLowerCase();
  const keywords = questionItem.expectedKeywords || [];
  const hasKeyword = keywords.some((kw) => lower.includes(kw.toLowerCase()));
  if (!hasKeyword) return false;

  const expectedPages = questionItem.expectedPages || [];
  if (expectedPages.length > 0 && !expectedPages.includes(chunk.pageNumber)) {
    return false;
  }
  return true;
}

function rankChunks(queryVec, allChunks, documentScope, k) {
  const pool = documentScope
    ? allChunks.filter((c) => c.filename === documentScope)
    : allChunks;

  const scored = pool.map((chunk) => ({
    filename: chunk.filename,
    pageNumber: chunk.pageNumber,
    chunkIndex: chunk.chunkIndex,
    text: chunk.text,
    similarity: cosineSimilarity(queryVec, chunk.embedding),
  }));

  scored.sort((a, b) => b.similarity - a.similarity);
  return scored.slice(0, k);
}

function summarizeDistribution(values) {
  if (!values.length) return { min: 0, median: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0
      ? (sorted[mid - 1] + sorted[mid]) / 2
      : sorted[mid];
  return {
    min: Number(sorted[0].toFixed(4)),
    median: Number(median.toFixed(4)),
    max: Number(sorted[sorted.length - 1].toFixed(4)),
  };
}

async function main() {
  const embedConfig = getEmbeddingConfig();
  const evalSet = JSON.parse(await fs.readFile(EVAL_SET_PATH, "utf8"));

  // Standalone questions (exclude turn-2 pronoun follow-ups, which require conversation condensing).
  const standaloneQuestions = evalSet.filter((q) => q.turn !== 2);
  const answerQuestions = standaloneQuestions.filter((q) => q.expectedBehavior === "answer");
  const refuseQuestions = standaloneQuestions.filter((q) => q.expectedBehavior === "refuse");

  const parsedDocs = [];
  for (const doc of EVAL_DOCS) {
    const pages = await parsePdf(doc.path);
    const pdfHash = await hashFile(doc.path);
    parsedDocs.push({ ...doc, pages, pdfHash });
  }

  const queryVectors = await getEmbeddedQueries(standaloneQuestions, embedConfig);

  // EXPERIMENT A: Chunk size & overlap comparison
  const experimentA = [];
  let baselineChunks = null;

  for (const cfg of CHUNK_CONFIGS) {
    const docChunkArrays = [];
    for (const doc of parsedDocs) {
      const embedded = await getEmbeddedChunksForConfig(doc, doc.pages, doc.pdfHash, cfg, embedConfig);
      docChunkArrays.push(embedded);
    }

    const allChunks = docChunkArrays.flat();
    if (cfg.chunkSize === 800 && cfg.overlap === 120) {
      baselineChunks = allChunks;
    }

    let hit1 = 0;
    let hit3 = 0;
    let hit5 = 0;
    let mrrSum = 0;

    for (const q of answerQuestions) {
      const top5 = rankChunks(queryVectors[q.id], allChunks, q.documentScope, 5);
      const firstHitIdx = top5.findIndex((c) => isChunkHit(c, q));

      if (firstHitIdx === 0) hit1++;
      if (firstHitIdx !== -1 && firstHitIdx < 3) hit3++;
      if (firstHitIdx !== -1) {
        hit5++;
        mrrSum += 1 / (firstHitIdx + 1);
      }
    }

    const n = answerQuestions.length;
    experimentA.push({
      config: `${cfg.chunkSize}/${cfg.overlap}`,
      chunkSize: cfg.chunkSize,
      overlap: cfg.overlap,
      totalChunks: allChunks.length,
      avgChunksPerDoc: Number((allChunks.length / parsedDocs.length).toFixed(1)),
      hitAt1: Number((hit1 / n).toFixed(4)),
      hitAt3: Number((hit3 / n).toFixed(4)),
      hitAt5: Number((hit5 / n).toFixed(4)),
      mrr: Number((mrrSum / n).toFixed(4)),
    });
  }

  console.log("\n=== EXPERIMENT A: Chunk Size & Overlap (25 standalone answerable questions) ===");
  console.table(experimentA);

  // EXPERIMENT B: Top-K (3, 5, 8) and Threshold Sweep on 800/120
  const topKMetrics = [];
  for (const k of [3, 5, 8]) {
    let hits = 0;
    let mrrSum = 0;
    for (const q of answerQuestions) {
      const topK = rankChunks(queryVectors[q.id], baselineChunks, q.documentScope, k);
      const idx = topK.findIndex((c) => isChunkHit(c, q));
      if (idx !== -1) {
        hits++;
        mrrSum += 1 / (idx + 1);
      }
    }
    topKMetrics.push({
      k,
      hitAtK: Number((hits / answerQuestions.length).toFixed(4)),
      mrrAtK: Number((mrrSum / answerQuestions.length).toFixed(4)),
    });
  }

  console.log("\n=== EXPERIMENT B1: Top-K Comparison (800/120) ===");
  console.table(topKMetrics);

  const scoredAll = standaloneQuestions.map((q) => {
    const top1 = rankChunks(queryVectors[q.id], baselineChunks, q.documentScope, 1)[0];
    return {
      id: q.id,
      category: q.category,
      expectedBehavior: q.expectedBehavior,
      topScore: Number((top1?.similarity ?? 0).toFixed(4)),
    };
  });

  const answerScores = scoredAll
    .filter((s) => s.expectedBehavior === "answer")
    .map((s) => s.topScore);
  const refuseScores = scoredAll
    .filter((s) => s.expectedBehavior === "refuse")
    .map((s) => s.topScore);
  const nearMissScores = scoredAll
    .filter((s) => s.category === "near-miss-refusal")
    .map((s) => s.topScore);
  const oodScores = scoredAll
    .filter((s) => s.category === "out-of-domain-refusal")
    .map((s) => s.topScore);

  const distributions = {
    answerable: summarizeDistribution(answerScores),
    refuseAll: summarizeDistribution(refuseScores),
    nearMissRefusal: summarizeDistribution(nearMissScores),
    outOfDomainRefusal: summarizeDistribution(oodScores),
  };

  console.log("\n=== EXPERIMENT B2: Top-1 Score Distribution ===");
  console.table(distributions);

  const thresholdSweep = [];
  for (let t = 50; t <= 70; t += 2) {
    const threshold = t / 100;
    let tpRefuse = 0; // refuse question blocked (< threshold)
    let fpRefuse = 0; // answer question wrongly blocked (< threshold)
    let fnRefuse = 0; // refuse question leaked (>= threshold)

    for (const row of scoredAll) {
      const blocked = row.topScore < threshold;
      if (row.expectedBehavior === "refuse") {
        if (blocked) tpRefuse++;
        else fnRefuse++;
      } else {
        if (blocked) fpRefuse++;
      }
    }

    const totalBlocked = tpRefuse + fpRefuse;
    thresholdSweep.push({
      threshold: threshold.toFixed(2),
      refusalPrecision: totalBlocked > 0 ? Number((tpRefuse / totalBlocked).toFixed(4)) : 1,
      refusalRecall: Number((tpRefuse / refuseQuestions.length).toFixed(4)),
      falseRefusalRate: Number((fpRefuse / answerQuestions.length).toFixed(4)),
      leakRate: Number((fnRefuse / refuseQuestions.length).toFixed(4)),
    });
  }

  console.log("\n=== EXPERIMENT B3: Threshold Sweep (0.50 to 0.70) ===");
  console.table(thresholdSweep);

  await fs.mkdir(RESULTS_DIR, { recursive: true });
  await fs.writeFile(
    path.join(RESULTS_DIR, "retrieval-eval.json"),
    JSON.stringify(
      {
        questionCounts: {
          standaloneAnswerable: answerQuestions.length,
          standaloneRefuse: refuseQuestions.length,
          totalStandalone: standaloneQuestions.length,
        },
        experimentA,
        experimentB: {
          topKMetrics,
          distributions,
          thresholdSweep,
          perQuestionTop1: scoredAll,
        },
      },
      null,
      2
    ),
    "utf8"
  );
  console.log("\nSaved raw results to docs/eval-results/retrieval-eval.json");
  console.log(`Embedding requests used in this run: ${getEmbeddingRequestCount()}`);
}

main().catch((err) => {
  console.error("eval-retrieval failed:", err.message);
  console.error(`Embedding requests used before failure: ${getEmbeddingRequestCount()}`);
  process.exit(1);
});
