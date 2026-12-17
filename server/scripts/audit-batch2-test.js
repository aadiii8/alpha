import assert from "node:assert/strict";
import http from "node:http";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { query, closePool } from "../src/db/pool.js";
import { listDocuments } from "../src/db/queries.js";
import {
  consumeDailyChatQuota,
  consumeEmbedBudget,
  ensureEmbedBudgetAvailable,
  getDailyQuotaStatus,
} from "../src/services/quota.js";
import { ingestDocument, sanitizeFilename } from "../src/services/ingest.js";

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_DIR = path.resolve(__dirname, "..");

function record(results, name, ok, details = "") {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${details ? ` (${details})` : ""}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForReady(baseUrl, child) {
  for (let i = 0; i < 40; i++) {
    if (child.exitCode !== null) {
      throw new Error(`Test server exited early with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return;
    } catch {
      // Booting
    }
    await sleep(250);
  }
  throw new Error("Timed out waiting for test server.");
}

async function startServer(port, extraEnv = {}) {
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--env-file-if-exists=.env", "src/index.js"], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      ACCESS_KEY: "",
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  try {
    await waitForReady(baseUrl, child);
  } catch (err) {
    child.kill();
    throw new Error(`${err.message}\n${stderr}`);
  }

  return {
    baseUrl,
    async stop() {
      if (child.exitCode === null) {
        child.kill("SIGTERM");
        await sleep(300);
      }
    },
  };
}

function startSlowEmptyUpload(port) {
  const boundary = "----AlphaBatch2SlowBoundary";
  const head = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="slow-empty.txt"\r\n` +
      `Content-Type: text/plain\r\n\r\n`
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/api/documents",
        method: "POST",
        headers: {
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": head.length + tail.length,
        },
      },
      (res) => {
        let body = "";
        res.on("data", (d) => {
          body += d;
        });
        res.on("end", () => {
          resolve({ status: res.statusCode, body });
        });
      }
    );
    req.on("error", reject);
    req.write(head);
    // Keep the multipart upload open for 500ms so a concurrent request hits the upload lock.
    setTimeout(() => {
      req.end(tail);
    }, 500);
  });
}

async function run() {
  const results = [];
  const today = new Date().toISOString().slice(0, 10);

  // Snapshot today's daily_quota row so test mutations leave real counters untouched.
  const snapshotRes = await query(
    `SELECT chat_requests, embed_requests FROM daily_quota WHERE usage_date = $1`,
    [today]
  );
  const priorQuota = snapshotRes.rows[0] ?? null;

  try {
    // 1. Fix 6: sanitizeFilename traversal stripping, control chars, and max 180 char truncation
    const traversal = sanitizeFilename("../../etc/evil\u0000report.pdf");
    const winPath = sanitizeFilename("C:\\Users\\Zoro\\Downloads\\notes.txt");
    const veryLong = sanitizeFilename(`${"x".repeat(240)}.docx`);
    const emptyFallback = sanitizeFilename("...");
    const fnOk =
      traversal === "evilreport.pdf" &&
      winPath === "notes.txt" &&
      veryLong.length === 180 &&
      veryLong.endsWith(".docx") &&
      emptyFallback.length > 0;
    record(
      results,
      "Fix 6) sanitizeFilename strips traversal/control chars & caps length to 180 preserving extension",
      fnOk,
      `traversal="${traversal}", longLen=${veryLong.length}`
    );

    // 2. Fix 4a: DB-persisted daily_quota survives separate Node subprocess startup (Render restart simulation)
    await query(`DELETE FROM daily_quota WHERE usage_date = $1`, [today]);
    await consumeDailyChatQuota();
    await consumeEmbedBudget(3);
    await ensureEmbedBudgetAvailable(1);

    const { stdout: childOut } = await execFileAsync(
      process.execPath,
      [
        "--env-file-if-exists=.env",
        "--input-type=module",
        "-e",
        "import { getDailyQuotaStatus } from './src/services/quota.js'; import { closePool } from './src/db/pool.js'; console.log(JSON.stringify(await getDailyQuotaStatus())); await closePool();",
      ],
      { cwd: SERVER_DIR }
    );
    const persisted = JSON.parse(childOut.trim().split("\n").pop());
    record(
      results,
      "Fix 4a) Daily chat & embed quotas persist in PostgreSQL across process restarts",
      persisted.date === today && persisted.chatRequests === 1 && persisted.embedRequests === 3,
      JSON.stringify(persisted)
    );

    // 3. Fix 5b: Aborted signal stops embed/ingest immediately before touching Gemini
    const controller = new AbortController();
    controller.abort();
    let abortedCorrectly = false;
    try {
      await ingestDocument(
        {
          originalname: "abort-check.txt",
          mimetype: "text/plain",
          buffer: Buffer.from("Short factual document text for abort test.", "utf8"),
        },
        { abortSignal: controller.signal }
      );
    } catch (err) {
      abortedCorrectly = err.name === "AbortError";
    }
    record(
      results,
      "Fix 5b) Pre-aborted upload stops cleanly before embedding (0 Gemini calls)",
      abortedCorrectly,
      `aborted=${abortedCorrectly}`
    );

    // 4. Server integration: 404 conversation does not consume DB quota + concurrent upload returns 503 then releases
    const docs = await listDocuments();
    assert.ok(docs.length > 0, "Expected at least one document in DB");

    const srv = await startServer(5062, {
      RATE_LIMIT_GENERAL_MAX: "100",
      RATE_LIMIT_CHAT_MAX: "50",
      RATE_LIMIT_UPLOAD_MAX: "50",
    });

    try {
      const quotaBefore404 = await getDailyQuotaStatus();
      const missingConvRes = await fetch(`${srv.baseUrl}/api/chat/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: "Test question for missing conversation",
          documentIds: [Number(docs[0].id)],
          conversationId: "00000000-0000-4000-8000-000000000000",
        }),
      });
      const quotaAfter404 = await getDailyQuotaStatus();
      record(
        results,
        "Fix 4b) Non-existent conversationId (404) does not increment persistent chat quota",
        missingConvRes.status === 404 &&
          quotaAfter404.chatRequests === quotaBefore404.chatRequests,
        `status=${missingConvRes.status}, before=${quotaBefore404.chatRequests}, after=${quotaAfter404.chatRequests}`
      );

      // Slow concurrent upload test (0 Gemini calls because Request 1 ends empty -> 400)
      const slowUploadPromise = startSlowEmptyUpload(5062);
      await sleep(150);

      const busyForm = new FormData();
      busyForm.append(
        "file",
        new Blob([Buffer.from("Second concurrent upload.", "utf8")], { type: "text/plain" }),
        "concurrent.txt"
      );
      const busyRes = await fetch(`${srv.baseUrl}/api/documents`, {
        method: "POST",
        body: busyForm,
      });
      const busyBody = await busyRes.json();
      const slowOutcome = await slowUploadPromise;

      // Once slow upload finishes (400 empty), slot must release immediately.
      const afterForm = new FormData();
      afterForm.append("file", new Blob([Buffer.alloc(0)], { type: "text/plain" }), "empty-after.txt");
      const releasedRes = await fetch(`${srv.baseUrl}/api/documents`, {
        method: "POST",
        body: afterForm,
      });

      record(
        results,
        "Fix 5a) Concurrent upload guard returns 503 while active and releases cleanly afterwards",
        busyRes.status === 503 &&
          (busyBody.error || "").toLowerCase().includes("currently processing") &&
          slowOutcome.status === 400 &&
          releasedRes.status === 400,
        `concurrent=${busyRes.status}, slow=${slowOutcome.status}, after=${releasedRes.status}`
      );
    } finally {
      await srv.stop();
    }
  } finally {
    // Restore original daily_quota row cleanly.
    if (priorQuota) {
      await query(
        `INSERT INTO daily_quota (usage_date, chat_requests, embed_requests)
         VALUES ($1, $2, $3)
         ON CONFLICT (usage_date) DO UPDATE
           SET chat_requests = EXCLUDED.chat_requests,
               embed_requests = EXCLUDED.embed_requests`,
        [today, priorQuota.chat_requests, priorQuota.embed_requests]
      );
    } else {
      await query(`DELETE FROM daily_quota WHERE usage_date = $1`, [today]);
    }
    await closePool();
  }

  console.log(`\nBatch 2 Verification: ${results.filter(Boolean).length}/${results.length} checks passed!`);
  if (results.some((ok) => !ok)) {
    process.exitCode = 1;
  }
}

run().catch(async (err) => {
  console.error("FAIL: Batch 2 verification crashed:", err.stack || err.message);
  await closePool();
  process.exitCode = 1;
});
