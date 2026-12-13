import { closePool, query } from "../src/db/pool.js";
import {
  deleteDocument,
  insertChunks,
  insertDocument,
  searchChunks,
} from "../src/db/queries.js";

const DIMENSION = 768;

function randomNormalizedVector(dim) {
  const vec = Array.from({ length: dim }, () => Math.random() * 2 - 1);
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
}

function recordCheck(results, label, passed, detail = "") {
  const status = passed ? "PASS" : "FAIL";
  const suffix = detail ? ` (${detail})` : "";
  console.log(`${status}: ${label}${suffix}`);
  results.push(passed);
}

async function runSmokeTest() {
  const checks = [];
  let createdDocId = null;

  const vec0 = randomNormalizedVector(DIMENSION);
  const queryVec = randomNormalizedVector(DIMENSION);
  const vec2 = randomNormalizedVector(DIMENSION);

  try {
    const doc = await insertDocument({
      filename: "smoke-test-doc.pdf",
      mimeType: "application/pdf",
      pageCount: 2,
      chunkCount: 3,
    });
    createdDocId = doc.id;
    recordCheck(checks, "Insert test document", Boolean(doc?.id), `id=${doc.id}`);

    const insertedCount = await insertChunks(doc.id, [
      { chunkIndex: 0, pageNumber: 1, content: "Unrelated chunk zero.", embedding: vec0 },
      { chunkIndex: 1, pageNumber: 2, content: "Exact target match chunk.", embedding: queryVec },
      { chunkIndex: 2, pageNumber: 2, content: "Unrelated chunk two.", embedding: vec2 },
    ]);
    recordCheck(checks, "Insert 3 chunks in transaction", insertedCount === 3, `count=${insertedCount}`);

    const matches = await searchChunks(queryVec, 4, [doc.id]);
    const topMatch = matches[0];
    const isExactMatchFirst =
      matches.length === 3 &&
      topMatch.chunkIndex === 1 &&
      topMatch.pageNumber === 2 &&
      topMatch.filename === "smoke-test-doc.pdf" &&
      Math.abs(Number(topMatch.similarity) - 1) < 1e-4;

    recordCheck(
      checks,
      "searchChunks returns exact match first with similarity ~1",
      isExactMatchFirst,
      `topChunk=${topMatch?.chunkIndex}, similarity=${Number(topMatch?.similarity).toFixed(6)}`
    );

    const deleted = await deleteDocument(doc.id);
    createdDocId = null;
    recordCheck(checks, "Delete test document", Boolean(deleted?.id), `id=${deleted?.id}`);

    const remainingRes = await query(
      "SELECT COUNT(*)::int AS count FROM chunks WHERE document_id = $1",
      [doc.id]
    );
    const remainingCount = remainingRes.rows[0]?.count ?? -1;
    recordCheck(
      checks,
      "Cascade delete removed all test chunks",
      remainingCount === 0,
      `remaining=${remainingCount}`
    );
  } finally {
    // Clean up even if an intermediate assertion failed.
    if (createdDocId) {
      await deleteDocument(createdDocId).catch(() => {});
    }
    await closePool();
  }

  if (checks.some((ok) => !ok)) {
    process.exitCode = 1;
  }
}

runSmokeTest().catch((err) => {
  console.error("FAIL: Smoke test threw an unexpected error:", err.message);
  process.exitCode = 1;
});
