import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { env } from "../src/config/env.js";
import { getGeminiClient, sleep } from "../src/config/gemini.js";
import { closePool, query } from "../src/db/pool.js";
import { saveDocumentWithChunks } from "../src/db/queries.js";
import { chunkPages } from "../src/services/chunker.js";
import { getLowestThinkingLevel } from "../src/services/llm.js";
import { parsePdf } from "../src/services/parser.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..", "..");
const CACHE_DIR = path.join(ROOT_DIR, "eval", ".cache");
const EVAL_SET_PATH = path.join(ROOT_DIR, "docs", "eval-set.json");
const RESULTS_PATH = path.join(ROOT_DIR, "docs", "eval-results", "answers-eval.json");
const PARTIAL_PATH = path.join(ROOT_DIR, "docs", "eval-results", "answers-eval.partial.json");

const BASE_URL = `http://localhost:${env.port}`;
const NOT_FOUND_MESSAGE = "I could not find this in the document.";

const EVAL_DOCS = [
  { filename: "ai_conversation_export.pdf", path: "D:/vibecoding/test-docs/ai_conversation_export.pdf" },
  { filename: "2005.11401_rag.pdf", path: "D:/vibecoding/test-docs/2005.11401_rag.pdf" },
  { filename: "1706.03762_attention.pdf", path: "D:/vibecoding/test-docs/1706.03762_attention.pdf" },
];

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[idx]);
}

async function readJsonOrNull(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

async function savePartial(partial) {
  await fs.mkdir(path.dirname(PARTIAL_PATH), { recursive: true });
  await fs.writeFile(PARTIAL_PATH, JSON.stringify(partial, null, 2), "utf8");
}

async function trySeedFromCache(doc) {
  const safeName = doc.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  const cachePath = path.join(CACHE_DIR, `chunks_${safeName}_800_120.json`);
  const cached = await readJsonOrNull(cachePath);
  if (!cached) return null;

  const buf = await fs.readFile(doc.path);
  const contentHash = crypto.createHash("sha256").update(buf).digest("hex");
  if (
    cached.pdfHash !== contentHash ||
    cached.dimension !== 768 ||
    cached.model !== env.embeddingModel ||
    !Array.isArray(cached.chunks)
  ) {
    return null;
  }

  // Verify cached 800/120 chunk text matches exactly what the app produces now.
  const pages = await parsePdf(doc.path);
  const currentChunks = chunkPages(pages, { chunkSize: 800, overlap: 120 });
  if (cached.chunks.length !== currentChunks.length) return null;

  for (let i = 0; i < currentChunks.length; i++) {
    if (
      cached.chunks[i].text !== currentChunks[i].text ||
      cached.chunks[i].pageNumber !== currentChunks[i].pageNumber ||
      cached.chunks[i].chunkIndex !== currentChunks[i].chunkIndex
    ) {
      return null;
    }
  }

  const saved = await saveDocumentWithChunks(
    {
      filename: doc.filename,
      mimeType: "application/pdf",
      contentHash,
      pageCount: pages.length,
      chunkCount: currentChunks.length,
    },
    cached.chunks.map((c) => ({
      chunkIndex: c.chunkIndex,
      pageNumber: c.pageNumber,
      content: c.text,
      embedding: c.embedding,
    }))
  );
  console.log(
    `Seeded ${doc.filename} into Neon from cached 800/120 vectors (id=${saved.id}, chunks=${saved.chunk_count}, 0 embedding API calls).`
  );
  return Number(saved.id);
}

async function ensureAllEvalDocs() {
  const listRes = await fetch(`${BASE_URL}/api/documents`);
  const docs = (await listRes.json()).documents || [];
  const byName = new Map(docs.map((d) => [d.filename, Number(d.id)]));

  for (const doc of EVAL_DOCS) {
    if (byName.has(doc.filename)) {
      console.log(`Document already in DB: ${doc.filename} (id=${byName.get(doc.filename)})`);
      continue;
    }

    const seededId = await trySeedFromCache(doc);
    if (seededId) {
      byName.set(doc.filename, seededId);
      continue;
    }

    console.log(`Uploading ${doc.filename} to server...`);
    const buf = await fs.readFile(doc.path);
    const form = new FormData();
    form.append("file", new Blob([buf], { type: "application/pdf" }), doc.filename);
    const upRes = await fetch(`${BASE_URL}/api/documents`, { method: "POST", body: form });
    const upBody = await upRes.json();

    if (upRes.status === 201) {
      byName.set(doc.filename, Number(upBody.document.id));
      console.log(`Uploaded ${doc.filename} (id=${upBody.document.id}, chunks=${upBody.document.chunk_count})`);
    } else if (upRes.status === 409 && upBody.existingId) {
      byName.set(doc.filename, Number(upBody.existingId));
    } else {
      throw new Error(`Failed to upload ${doc.filename}: ${upRes.status} ${upBody.error}`);
    }

    await sleep(5000);
  }

  return byName;
}

async function postChat(question, documentIds) {
  const start = Date.now();
  const res = await fetch(`${BASE_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, documentIds }),
  });
  const latencyMs = Date.now() - start;
  const topScore = res.headers.get("x-top-score");
  const body = await res.json();
  if (res.status === 429) {
    const err = new Error(body?.error || "Rate limit / quota exceeded (429).");
    err.status = 429;
    throw err;
  }
  return {
    status: res.status,
    latencyMs,
    topScore: topScore !== null ? Number(topScore) : null,
    body,
  };
}

async function callStream(question, documentIds, conversationId = null) {
  const start = Date.now();
  let ttftMs = null;
  let sourcesPayload = null;
  let donePayload = null;

  const res = await fetch(`${BASE_URL}/api/chat/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, documentIds, conversationId }),
  });
  if (!res.ok) {
    const body = await res.json();
    const err = new Error(`Stream HTTP ${res.status}: ${body.error}`);
    err.status = res.status;
    throw err;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const handleFrame = (frame) => {
    const lines = frame.split(/\r?\n/);
    let eventName = "message";
    const dataLines = [];
    for (const line of lines) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    if (!dataLines.length) return;
    const data = JSON.parse(dataLines.join("\n"));

    if (eventName === "sources") sourcesPayload = data;
    else if (eventName === "token" && ttftMs === null) ttftMs = Date.now() - start;
    else if (eventName === "done") donePayload = data;
    else if (eventName === "error") {
      const err = new Error(data.error || "Stream error");
      if ((data.error || "").toLowerCase().includes("quota")) err.status = 429;
      throw err;
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() ?? "";
    for (const f of frames) {
      if (f.trim()) handleFrame(f);
    }
  }
  if (buffer.trim()) handleFrame(buffer);

  return {
    ttftMs,
    latencyMs: Date.now() - start,
    sourcesPayload,
    donePayload,
  };
}

async function fetchFullChunksForSources(sources) {
  if (!sources?.length) return [];
  const docIds = sources.map((s) => Number(s.documentId));
  const chunkIdxs = sources.map((s) => Number(s.chunkIndex));
  const res = await query(
    `SELECT c.document_id AS "documentId", d.filename, c.chunk_index AS "chunkIndex", c.page_number AS "pageNumber", c.content
     FROM chunks c
     JOIN documents d ON d.id = c.document_id
     WHERE (c.document_id, c.chunk_index) IN (
       SELECT * FROM UNNEST($1::bigint[], $2::int[])
     )`,
    [docIds, chunkIdxs]
  );
  return res.rows;
}

function checkCitationAccuracy(item, answer, sources, fullChunks) {
  if (!sources?.length) return false;
  const citedPages = [...answer.matchAll(/p\.\s*(\d+)/gi)].map((m) => Number(m[1]));
  const sourcePages = new Set(sources.map((s) => Number(s.pageNumber)));
  const citationsExistInSources =
    citedPages.length > 0 && citedPages.every((p) => sourcePages.has(p));

  const expectedPages = item.expectedPages || [];
  const keywords = item.expectedKeywords || [];
  const hasSupportingChunk = fullChunks.some((ch) => {
    const pageOk = expectedPages.length === 0 || expectedPages.includes(Number(ch.pageNumber));
    const kwOk =
      keywords.length === 0 ||
      keywords.some((kw) => ch.content.toLowerCase().includes(kw.toLowerCase()));
    return pageOk && kwOk;
  });

  return citationsExistInSources && hasSupportingChunk;
}

async function judgeAnswer({ question, expectedBehavior, expectedKeywords, answer, fullChunks }) {
  const client = getGeminiClient();
  const model = env.llmModel;

  const contextText = fullChunks.length
    ? fullChunks
        .map((c, i) => `[Chunk ${i + 1}: ${c.filename}, p. ${c.pageNumber}]\n${c.content}`)
        .join("\n\n")
    : "(No context chunks retrieved)";

  const prompt = `You are a strict RAG evaluator. Rate the assistant's answer ONLY against the retrieved context.
Return valid JSON with keys "verdict" and "reason".
"verdict" MUST be one of: "correct", "partially correct", "incorrect", "hallucinated".
- Use "hallucinated" ONLY if the answer states factual claims that are NOT supported by the retrieved context.
- For "refuse" questions: "correct" if the assistant refused ("I could not find this in the document."), "hallucinated" or "incorrect" otherwise.
- For "answer" questions: "correct" if accurate and grounded in context, "partially correct" if incomplete or minor citation drift, "incorrect" if wrong or wrongly refused.

Expected behavior: ${expectedBehavior}
Expected keywords: ${JSON.stringify(expectedKeywords)}
Question: ${question}

Retrieved context:
${contextText}

Assistant answer:
${answer}`;

  try {
    const res = await client.models.generateContent({
      model,
      contents: prompt,
      config: {
        temperature: 0,
        responseMimeType: "application/json",
        httpOptions: { timeout: 25000 },
        thinkingConfig: { thinkingLevel: getLowestThinkingLevel(model) },
      },
    });
    const parsed = JSON.parse(res.text);
    return {
      verdict: parsed.verdict || "incorrect",
      reason: parsed.reason || "",
    };
  } catch (err) {
    return { verdict: "judge-error", reason: err.message?.split("\n")[0] || "error" };
  }
}

async function main() {
  const evalSet = JSON.parse(await fs.readFile(EVAL_SET_PATH, "utf8"));
  const partial = (await readJsonOrNull(PARTIAL_PATH)) || {
    records: [],
    ttftSamples: [],
    completedPairs: [],
    completedExtraStreams: [],
  };

  const completedIds = new Set(partial.records.map((r) => r.id));
  const nonFollowUps = evalSet.filter((q) => q.category !== "follow-up");
  const pairIds = [...new Set(evalSet.filter((q) => q.category === "follow-up").map((q) => q.pairId))];
  const extraStreamIds = ["q1", "q4", "tf1", "q6"];

  const remainingNonFollowUps = nonFollowUps.filter((q) => !completedIds.has(q.id));
  const remainingPairs = pairIds.filter((pid) => !partial.completedPairs.includes(pid));
  const remainingExtraStreams = extraStreamIds.filter(
    (id) => !partial.completedExtraStreams.includes(id)
  );

  const estimatedQueryEmbeddings =
    remainingNonFollowUps.length + remainingPairs.length * 2 + remainingExtraStreams.length;
  console.log(
    `Estimated live embedding requests needed for this run: ~${estimatedQueryEmbeddings} (0 for cached 800/120 docs, 1 per remaining question/stream).`
  );
  if (partial.records.length > 0) {
    console.log(
      `Resuming from checkpoint: ${partial.records.length}/${evalSet.length} questions already completed.`
    );
  }

  const docMap = await ensureAllEvalDocs();
  const createdConvIds = [];
  let embeddingRequestsUsed = 0;

  try {
    // 1. Run non-follow-up questions via POST /api/chat
    for (const item of remainingNonFollowUps) {
      const scopeIds = item.documentScope ? [docMap.get(item.documentScope)] : null;
      const res = await postChat(item.question, scopeIds);
      embeddingRequestsUsed++;

      const answer = res.body?.answer || "";
      const grounded = Boolean(res.body?.grounded);
      const sources = res.body?.sources || [];
      const fullChunks = await fetchFullChunksForSources(sources);

      let autoPass = false;
      if (item.expectedBehavior === "answer") {
        const hasKw = (item.expectedKeywords || []).some((kw) =>
          answer.toLowerCase().includes(kw.toLowerCase())
        );
        autoPass = res.status === 200 && grounded === true && hasKw;
      } else {
        autoPass = res.status === 200 && grounded === false && answer === NOT_FOUND_MESSAGE;
      }

      const citationOk =
        item.expectedBehavior === "answer" && grounded
          ? checkCitationAccuracy(item, answer, sources, fullChunks)
          : null;

      const judge = await judgeAnswer({
        question: item.question,
        expectedBehavior: item.expectedBehavior,
        expectedKeywords: item.expectedKeywords,
        answer,
        fullChunks,
      });

      partial.records.push({
        id: item.id,
        category: item.category,
        question: item.question,
        documentScope: item.documentScope,
        expectedBehavior: item.expectedBehavior,
        grounded,
        topScore: res.topScore,
        latencyMs: res.latencyMs,
        autoPass,
        citationOk,
        judgeVerdict: judge.verdict,
        judgeReason: judge.reason,
        sourcesCount: sources.length,
        answer,
      });
      await savePartial(partial);

      console.log(
        `[${item.id}] auto=${autoPass ? "PASS" : "FAIL"} | judge=${judge.verdict} | cite=${citationOk} | score=${res.topScore} | ${res.latencyMs}ms`
      );
      await sleep(350);
    }

    // 2. Run follow-up pairs via POST /api/chat/stream
    for (const pairId of remainingPairs) {
      const turns = evalSet
        .filter((q) => q.pairId === pairId)
        .sort((a, b) => a.turn - b.turn);

      let convId = null;
      for (const item of turns) {
        const scopeIds = item.documentScope ? [docMap.get(item.documentScope)] : null;
        const streamRes = await callStream(item.question, scopeIds, convId);
        embeddingRequestsUsed++;

        if (!convId && streamRes.donePayload?.conversationId) {
          convId = streamRes.donePayload.conversationId;
          createdConvIds.push(convId);
        }

        const answer = streamRes.donePayload?.answer || "";
        const grounded = Boolean(streamRes.donePayload?.grounded);
        const sources = streamRes.donePayload?.sources || [];
        const standalone = streamRes.sourcesPayload?.standaloneQuestion || item.question;
        const fullChunks = await fetchFullChunksForSources(sources);

        const hasKw = (item.expectedKeywords || []).some((kw) =>
          answer.toLowerCase().includes(kw.toLowerCase())
        );
        const standaloneOk =
          !item.expectedStandaloneKeywords ||
          item.expectedStandaloneKeywords.some((kw) =>
            standalone.toLowerCase().includes(kw.toLowerCase())
          );

        const autoPass = grounded === true && hasKw && standaloneOk;
        const citationOk = grounded
          ? checkCitationAccuracy(item, answer, sources, fullChunks)
          : false;

        const judge = await judgeAnswer({
          question: standalone,
          expectedBehavior: item.expectedBehavior,
          expectedKeywords: item.expectedKeywords,
          answer,
          fullChunks,
        });

        partial.ttftSamples.push({ id: item.id, ttftMs: streamRes.ttftMs, latencyMs: streamRes.latencyMs });
        partial.records.push({
          id: item.id,
          category: item.category,
          question: item.question,
          standaloneQuestion: standalone,
          documentScope: item.documentScope,
          expectedBehavior: item.expectedBehavior,
          grounded,
          topScore: sources[0]?.similarity ?? null,
          latencyMs: streamRes.latencyMs,
          ttftMs: streamRes.ttftMs,
          autoPass,
          citationOk,
          judgeVerdict: judge.verdict,
          judgeReason: judge.reason,
          sourcesCount: sources.length,
          answer,
        });
        console.log(
          `[${item.id}] auto=${autoPass ? "PASS" : "FAIL"} | judge=${judge.verdict} | cite=${citationOk} | ttft=${streamRes.ttftMs}ms | standalone="${standalone}"`
        );
        await sleep(350);
      }

      partial.completedPairs.push(pairId);
      await savePartial(partial);
    }

    // 3. Extra stream TTFT samples so TTFT sample size = 10
    for (const id of remainingExtraStreams) {
      const item = evalSet.find((q) => q.id === id);
      const scopeIds = item.documentScope ? [docMap.get(item.documentScope)] : null;
      const streamRes = await callStream(item.question, scopeIds, null);
      embeddingRequestsUsed++;
      if (streamRes.donePayload?.conversationId) {
        createdConvIds.push(streamRes.donePayload.conversationId);
      }
      partial.ttftSamples.push({ id: item.id, ttftMs: streamRes.ttftMs, latencyMs: streamRes.latencyMs });
      partial.completedExtraStreams.push(id);
      await savePartial(partial);
      await sleep(350);
    }

    const { records, ttftSamples } = partial;
    const answerRecs = records.filter((r) => r.expectedBehavior === "answer");
    const refuseRecs = records.filter((r) => r.expectedBehavior === "refuse");
    const groundedAnswers = answerRecs.filter((r) => r.grounded);
    const chatLatencies = records
      .filter((r) => r.category !== "follow-up")
      .map((r) => r.latencyMs);

    const summary = {
      totalQuestions: records.length,
      answerableCount: answerRecs.length,
      refuseCount: refuseRecs.length,
      answerAccuracyAuto: Number(
        (answerRecs.filter((r) => r.autoPass).length / answerRecs.length).toFixed(4)
      ),
      answerCorrectOrPartialJudge: Number(
        (
          answerRecs.filter((r) =>
            ["correct", "partially correct"].includes(r.judgeVerdict)
          ).length / answerRecs.length
        ).toFixed(4)
      ),
      refusalAccuracy: Number(
        (refuseRecs.filter((r) => r.autoPass).length / refuseRecs.length).toFixed(4)
      ),
      falseRefusalRate: Number(
        (answerRecs.filter((r) => !r.grounded).length / answerRecs.length).toFixed(4)
      ),
      hallucinationRateJudge: Number(
        (
          records.filter((r) => r.judgeVerdict === "hallucinated").length / records.length
        ).toFixed(4)
      ),
      citationAccuracy: Number(
        (
          groundedAnswers.filter((r) => r.citationOk).length /
          Math.max(1, groundedAnswers.length)
        ).toFixed(4)
      ),
      avgLatencyMs: Math.round(
        chatLatencies.reduce((a, b) => a + b, 0) / Math.max(1, chatLatencies.length)
      ),
      p95LatencyMs: percentile(chatLatencies, 95),
      ttftSampleCount: ttftSamples.length,
      avgTtftMs: Math.round(
        ttftSamples.reduce((a, b) => a + b.ttftMs, 0) / Math.max(1, ttftSamples.length)
      ),
      p95TtftMs: percentile(
        ttftSamples.map((s) => s.ttftMs),
        95
      ),
    };

    const failedOrPartial = records.filter(
      (r) =>
        !r.autoPass ||
        r.citationOk === false ||
        ["partially correct", "incorrect", "hallucinated"].includes(r.judgeVerdict)
    );

    console.log("\n=== EXPERIMENT C SUMMARY ===");
    console.table([summary]);
    console.log(`\n=== FAILED OR PARTIAL CASES (${failedOrPartial.length}) ===`);
    for (const f of failedOrPartial) {
      console.log(
        `- [${f.id}] (${f.category}) autoPass=${f.autoPass}, cite=${f.citationOk}, judge=${f.judgeVerdict} | reason: ${f.judgeReason}`
      );
    }

    await fs.writeFile(
      RESULTS_PATH,
      JSON.stringify({ summary, ttftSamples, failedOrPartial, records }, null, 2),
      "utf8"
    );
    await fs.unlink(PARTIAL_PATH).catch(() => {});
    console.log("\nSaved raw results to docs/eval-results/answers-eval.json");
    console.log(`Embedding requests used in this run: ${embeddingRequestsUsed}`);
  } catch (err) {
    await savePartial(partial);
    console.error(
      `eval-answers paused (${partial.records.length}/${evalSet.length} completed, ${embeddingRequestsUsed} embedding requests used): ${err.message}`
    );
    process.exitCode = 1;
  } finally {
    for (const id of createdConvIds) {
      await fetch(`${BASE_URL}/api/conversations/${id}`, { method: "DELETE" }).catch(() => {});
    }
    await closePool();
  }
}

main();
