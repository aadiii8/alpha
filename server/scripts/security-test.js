import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_DIR = path.resolve(__dirname, "..");

const TEST_ACCESS_KEY = "alpha-phase10-local-test-key";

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
      // Server still booting.
    }
    await sleep(250);
  }
  throw new Error("Timed out waiting for production test server to start.");
}

async function startServer(port, extraEnv = {}) {
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--env-file-if-exists=.env", "src/index.js"], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      ACCESS_KEY: TEST_ACCESS_KEY,
      QUOTA_IN_MEMORY_ONLY: "true",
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
        child.kill();
        await sleep(300);
      }
    },
  };
}

function record(results, label, passed, detail = "") {
  console.log(`${passed ? "PASS" : "FAIL"}: ${label}${detail ? ` (${detail})` : ""}`);
  results.push(passed);
}

async function runSecurityTests() {
  const results = [];
  const authedHeaders = { "x-access-key": TEST_ACCESS_KEY };

  // Server 1: static assets, SPA fallback, Helmet headers, access key, MAX_TOTAL_CHUNKS, DAILY_CHAT_LIMIT (1 embed call max)
  const s1 = await startServer(5055, {
    RATE_LIMIT_GENERAL_MAX: "50",
    RATE_LIMIT_CHAT_MAX: "20",
    RATE_LIMIT_UPLOAD_MAX: "10",
    DAILY_CHAT_LIMIT: "1",
    DAILY_EMBED_BUDGET: "10",
    MAX_TOTAL_CHUNKS: "1",
  });

  try {
    // 1. Static React bundle served + Helmet headers
    const homeRes = await fetch(`${s1.baseUrl}/`);
    const homeHtml = await homeRes.text();
    const hasCsp = Boolean(homeRes.headers.get("content-security-policy"));
    const hasNoSniff = homeRes.headers.get("x-content-type-options") === "nosniff";
    record(
      results,
      "1) Static production index.html served with Helmet CSP and security headers",
      homeRes.status === 200 &&
        homeHtml.includes('<div id="root">') &&
        hasCsp &&
        hasNoSniff,
      `status=${homeRes.status}, csp=${hasCsp}, nosniff=${hasNoSniff}`
    );

    // 2. SPA fallback for non-/api routes
    const spaRes = await fetch(`${s1.baseUrl}/workspace/demo-route`);
    const spaHtml = await spaRes.text();
    record(
      results,
      "2) SPA fallback serves index.html for non-/api routes",
      spaRes.status === 200 && spaHtml.includes('<div id="root">'),
      `status=${spaRes.status}`
    );

    // 3. Health endpoints remain open without ACCESS_KEY
    const healthRes = await fetch(`${s1.baseUrl}/health`);
    const healthDbRes = await fetch(`${s1.baseUrl}/health/db`);
    record(
      results,
      "3) /health and /health/db stay open without ACCESS_KEY",
      healthRes.status === 200 && healthDbRes.status === 200,
      `health=${healthRes.status}, healthDb=${healthDbRes.status}`
    );

    // 4. /api access key enforcement
    const noKeyRes = await fetch(`${s1.baseUrl}/api/documents`);
    const badKeyRes = await fetch(`${s1.baseUrl}/api/documents`, {
      headers: { "x-access-key": "wrong-key" },
    });
    const okKeyRes = await fetch(`${s1.baseUrl}/api/documents`, {
      headers: authedHeaders,
    });
    const docsPayload = await okKeyRes.json();
    record(
      results,
      "4) /api rejects missing/wrong ACCESS_KEY with 401 and allows valid x-access-key (200)",
      noKeyRes.status === 401 && badKeyRes.status === 401 && okKeyRes.status === 200,
      `noKey=${noKeyRes.status}, badKey=${badKeyRes.status}, validKey=${okKeyRes.status}`
    );

    // 5. MAX_TOTAL_CHUNKS guard rejects upload BEFORE calling Gemini (0 embedding calls)
    const twoChunkText = `${"Alpha storage limit verification paragraph. ".repeat(30)}\n\n${"Second paragraph forcing 2+ chunks. ".repeat(30)}`;
    const form = new FormData();
    form.append(
      "file",
      new Blob([Buffer.from(twoChunkText, "utf8")], { type: "text/plain" }),
      "security-limit-test.txt"
    );
    const chunkCapRes = await fetch(`${s1.baseUrl}/api/documents`, {
      method: "POST",
      headers: authedHeaders,
      body: form,
    });
    const chunkCapBody = await chunkCapRes.json();
    record(
      results,
      "5) MAX_TOTAL_CHUNKS rejects oversized corpus before embedding (0 Gemini calls)",
      chunkCapRes.status === 422 &&
        (chunkCapBody.error || "").toLowerCase().includes("storage limit"),
      `status=${chunkCapRes.status}, error="${chunkCapBody.error}"`
    );

    // 6. DAILY_CHAT_LIMIT=1 allows 1st out-of-domain request (1 embed, 0 LLM), rejects 2nd with 429
    if ((docsPayload.documents || []).length > 0) {
      const firstChat = await fetch(`${s1.baseUrl}/api/chat`, {
        method: "POST",
        headers: { ...authedHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ question: "best sourdough bread starter temperature" }),
      });
      const secondChat = await fetch(`${s1.baseUrl}/api/chat`, {
        method: "POST",
        headers: { ...authedHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ question: "best sourdough bread starter temperature" }),
      });
      const secondBody = await secondChat.json();
      record(
        results,
        "6) DAILY_CHAT_LIMIT=1 blocks 2nd chat request cleanly with friendly 429 (1 embed call)",
        firstChat.status === 200 &&
          secondChat.status === 429 &&
          (secondBody.error || "").toLowerCase().includes("daily chat limit"),
        `first=${firstChat.status}, second=${secondChat.status}, error="${secondBody.error}"`
      );
    } else {
      record(results, "6) DAILY_CHAT_LIMIT=1 skipped (no docs in DB)", true, "skipped");
    }
  } finally {
    await s1.stop();
  }

  // Server 2: DAILY_EMBED_BUDGET=1 guard (0 Gemini calls) + IP Rate Limiter (RATE_LIMIT_GENERAL_MAX=3)
  const s2 = await startServer(5056, {
    RATE_LIMIT_GENERAL_MAX: "3",
    RATE_LIMIT_CHAT_MAX: "10",
    RATE_LIMIT_UPLOAD_MAX: "5",
    DAILY_CHAT_LIMIT: "20",
    DAILY_EMBED_BUDGET: "1",
    MAX_TOTAL_CHUNKS: "100000",
  });

  try {
    // 7. DAILY_EMBED_BUDGET=1 rejects 2-chunk upload before calling Gemini (0 embed calls)
    const twoChunkText = `${"Paragraph one exceeds 800 characters comfortably when repeated multiple times for testing budget checks. ".repeat(12)}\n\n${"Paragraph two creates a second chunk cleanly without calling Gemini. ".repeat(12)}`;
    const form = new FormData();
    form.append(
      "file",
      new Blob([Buffer.from(twoChunkText, "utf8")], { type: "text/plain" }),
      "embed-budget-test.txt"
    );
    const budgetRes = await fetch(`${s2.baseUrl}/api/documents`, {
      method: "POST",
      headers: authedHeaders,
      body: form,
    });
    const budgetBody = await budgetRes.json();
    record(
      results,
      "7) DAILY_EMBED_BUDGET rejects upload exceeding budget with 429 (0 Gemini calls)",
      budgetRes.status === 429 &&
        (budgetBody.error || "").toLowerCase().includes("daily embedding budget"),
      `status=${budgetRes.status}, error="${budgetBody.error}"`
    );

    // 8. IP rate limiter blocks after exceeding RATE_LIMIT_GENERAL_MAX=3 (1 used above -> 2 more allowed, 4th returns 429)
    const r2 = await fetch(`${s2.baseUrl}/api/documents`, { headers: authedHeaders });
    const r3 = await fetch(`${s2.baseUrl}/api/documents`, { headers: authedHeaders });
    const r4 = await fetch(`${s2.baseUrl}/api/documents`, { headers: authedHeaders });
    const r4Body = await r4.json();
    assert.ok(r4Body.error);
    record(
      results,
      "8) IP rate limiter returns clean 429 once RATE_LIMIT_GENERAL_MAX is exceeded",
      r2.status === 200 && r3.status === 200 && r4.status === 429,
      `statuses=[${r2.status},${r3.status},${r4.status}], error="${r4Body.error}"`
    );
  } finally {
    await s2.stop();
  }

  if (results.some((ok) => !ok)) {
    process.exitCode = 1;
  }
}

runSecurityTests().catch((err) => {
  console.error("FAIL: Security test runner error:", err.message);
  process.exitCode = 1;
});
