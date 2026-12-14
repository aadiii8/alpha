import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "../src/config/env.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..", "..");

const BASE_URL = `http://localhost:${env.port}`;
const TEST_PDF_PATH = "D:\\vibecoding\\test-docs\\ai_conversation_export.pdf";
const EVAL_PATH = path.join(ROOT_DIR, "docs", "eval-questions.json");
const NOT_FOUND_MESSAGE = "I could not find this in the document.";
const DELAY_BETWEEN_CALLS_MS = 500;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function recordCheck(results, label, passed, detail = "") {
  const status = passed ? "PASS" : "FAIL";
  const suffix = detail ? ` (${detail})` : "";
  console.log(`${status}: ${label}${suffix}`);
  results.push(passed);
}

async function ensurePdfDocument() {
  const listRes = await fetch(`${BASE_URL}/api/documents`);
  const listBody = await listRes.json();
  const existing = (listBody.documents || []).find(
    (d) => d.filename === "ai_conversation_export.pdf"
  );
  if (existing) {
    console.log(`Using existing PDF document in DB (id=${existing.id}).`);
    return Number(existing.id);
  }

  const pdfBuffer = await fs.readFile(TEST_PDF_PATH);
  const form = new FormData();
  form.append("file", new Blob([pdfBuffer], { type: "application/pdf" }), "ai_conversation_export.pdf");

  const uploadRes = await fetch(`${BASE_URL}/api/documents`, {
    method: "POST",
    body: form,
  });
  const uploadBody = await uploadRes.json();
  if (uploadRes.status !== 201 && uploadRes.status !== 409) {
    throw new Error(`Failed to ensure test PDF: HTTP ${uploadRes.status} ${uploadBody.error}`);
  }
  const docId = Number(uploadBody.document?.id ?? uploadBody.existingId);
  console.log(`Ingested ai_conversation_export.pdf (id=${docId}).`);
  return docId;
}

async function uploadScopedTxt() {
  const content = [
    `Campus Bakery Menu ${Date.now()}`,
    "",
    "Today's special at the campus bakery is sourdough garlic bread and cold-brew iced coffee.",
    "The bakery opens at 8:00 AM and closes at 6:00 PM on weekdays.",
  ].join("\n");

  const form = new FormData();
  form.append("file", new Blob([content], { type: "text/plain" }), "campus-bakery.txt");

  const res = await fetch(`${BASE_URL}/api/documents`, {
    method: "POST",
    body: form,
  });
  const body = await res.json();
  if (res.status !== 201) {
    throw new Error(`Failed to upload scoped TXT: HTTP ${res.status} ${body.error}`);
  }
  return Number(body.document.id);
}

async function postChat(payload) {
  const start = Date.now();
  const res = await fetch(`${BASE_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const elapsedMs = Date.now() - start;
  const topScoreHeader = res.headers.get("x-top-score");
  const body = await res.json();
  return {
    status: res.status,
    elapsedMs,
    topScore: topScoreHeader ? Number(topScoreHeader) : null,
    body,
  };
}

async function runChatTests() {
  const results = [];
  let scopedTxtId = null;

  try {
    const pdfDocId = await ensurePdfDocument();
    scopedTxtId = await uploadScopedTxt();
    const evalQuestions = JSON.parse(await fs.readFile(EVAL_PATH, "utf8"));

    const expectedSinglePages = {
      q1: 1,
      q2: 1,
      q3: 3,
    };

    console.log("\n=== Eval Questions ===");
    for (const item of evalQuestions) {
      const res = await postChat({
        question: item.question,
        documentIds: [pdfDocId],
      });

      const answer = res.body?.answer || "";
      const grounded = res.body?.grounded;
      const sources = res.body?.sources || [];
      const topScoreStr = res.topScore !== null ? res.topScore.toFixed(4) : "n/a";

      console.log(
        `\n[${item.id}] expected=${item.expectedBehavior} | topScore=${topScoreStr} | grounded=${grounded} | time=${res.elapsedMs}ms`
      );
      console.log(`Q: ${item.question}`);
      console.log(`A: ${answer.replace(/\n+/g, " ")}`);
      if (sources.length > 0) {
        const srcSummary = sources
          .map((s) => `${s.filename} p.${s.pageNumber} (${s.similarity})`)
          .join(", ");
        console.log(`Sources: ${srcSummary}`);
      }

      if (item.expectedBehavior === "answer") {
        const lower = answer.toLowerCase();
        const hasKeyword = item.expectedKeywords.some((kw) =>
          lower.includes(kw.toLowerCase())
        );
        recordCheck(
          results,
          `a) ${item.id} grounded=true and contains expected keyword`,
          res.status === 200 && grounded === true && hasKeyword,
          `topScore=${topScoreStr}, time=${res.elapsedMs}ms`
        );

        if (expectedSinglePages[item.id]) {
          const expectedPage = expectedSinglePages[item.id];
          const hasCitation = sources.some(
            (s) =>
              s.filename === "ai_conversation_export.pdf" &&
              s.pageNumber === expectedPage
          );
          recordCheck(
            results,
            `c) ${item.id} sources include ai_conversation_export.pdf p.${expectedPage}`,
            hasCitation,
            `pages=[${sources.map((s) => s.pageNumber).join(",")}]`
          );
        }
      } else {
        recordCheck(
          results,
          `b) ${item.id} grounded=false and exact refusal`,
          res.status === 200 && grounded === false && answer === NOT_FOUND_MESSAGE,
          `topScore=${topScoreStr}, time=${res.elapsedMs}ms`
        );
      }

      await sleep(DELAY_BETWEEN_CALLS_MS);
    }

    // d) Scoping check: ask a LangGraph question while scoped only to campus-bakery.txt
    console.log("\n=== Scoping & Validation Checks ===");
    const scopeRes = await postChat({
      question: "What are the core concepts of LangGraph mentioned in the document?",
      documentIds: [scopedTxtId],
    });
    const scopeScore = scopeRes.topScore !== null ? scopeRes.topScore.toFixed(4) : "n/a";
    console.log(
      `[scope] topScore=${scopeScore} | grounded=${scopeRes.body?.grounded} | time=${scopeRes.elapsedMs}ms | A: ${scopeRes.body?.answer}`
    );
    recordCheck(
      results,
      "d) documentIds scoping excludes PDF and refuses LangGraph question",
      scopeRes.status === 200 &&
        scopeRes.body?.grounded === false &&
        scopeRes.body?.answer === NOT_FOUND_MESSAGE,
      `topScore=${scopeScore}, time=${scopeRes.elapsedMs}ms`
    );

    // e) Validation checks
    const emptyRes = await postChat({ question: "   " });
    recordCheck(
      results,
      "e1) Empty question rejected with 400",
      emptyRes.status === 400,
      `status=${emptyRes.status}`
    );

    const longRes = await postChat({ question: "a".repeat(1001) });
    recordCheck(
      results,
      "e2) Question over 1000 chars rejected with 400",
      longRes.status === 400,
      `status=${longRes.status}`
    );

    const missingDocsRes = await postChat({
      question: "What is LangGraph?",
      documentIds: [99999999],
    });
    recordCheck(
      results,
      'e3) Non-existent documentIds rejected with 400 ("Upload a document first")',
      missingDocsRes.status === 400 &&
        missingDocsRes.body?.error === "Upload a document first",
      `status=${missingDocsRes.status}, error=${missingDocsRes.body?.error}`
    );
  } finally {
    if (scopedTxtId) {
      await fetch(`${BASE_URL}/api/documents/${scopedTxtId}`, {
        method: "DELETE",
      }).catch(() => {});
    }
  }

  if (results.some((ok) => !ok)) {
    process.exitCode = 1;
  }
}

runChatTests().catch((err) => {
  console.error("FAIL: Chat test script error:", err.message);
  process.exitCode = 1;
});
