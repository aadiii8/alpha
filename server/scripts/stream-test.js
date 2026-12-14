import fs from "node:fs/promises";
import { env } from "../src/config/env.js";
import { closePool, query } from "../src/db/pool.js";

const BASE_URL = `http://localhost:${env.port}`;
const TEST_PDF_PATH = "D:\\vibecoding\\test-docs\\ai_conversation_export.pdf";
const NOT_FOUND_MESSAGE = "I could not find this in the document.";
const DELAY_MS = 500;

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
  form.append(
    "file",
    new Blob([pdfBuffer], { type: "application/pdf" }),
    "ai_conversation_export.pdf"
  );
  const res = await fetch(`${BASE_URL}/api/documents`, { method: "POST", body: form });
  const body = await res.json();
  if (res.status !== 201 && res.status !== 409) {
    throw new Error(`Failed to ingest test PDF: ${res.status} ${body.error}`);
  }
  return Number(body.document?.id ?? body.existingId);
}

async function callStream(payload, { abortAfterFirstToken = false } = {}) {
  const controller = new AbortController();
  const startedAt = Date.now();
  let ttftMs = null;

  const events = [];
  const tokens = [];
  let sourcesPayload = null;
  let donePayload = null;
  let errorPayload = null;

  try {
    const res = await fetch(`${BASE_URL}/api/chat/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errBody = await res.json();
      throw new Error(`HTTP ${res.status}: ${errBody.error}`);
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
      events.push(eventName);

      if (eventName === "sources") {
        sourcesPayload = data;
      } else if (eventName === "token") {
        if (ttftMs === null) ttftMs = Date.now() - startedAt;
        tokens.push(data.text || "");
        if (abortAfterFirstToken) {
          controller.abort();
        }
      } else if (eventName === "done") {
        donePayload = data;
      } else if (eventName === "error") {
        errorPayload = data;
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
  } catch (err) {
    if (err.name !== "AbortError") throw err;
  }

  return {
    events,
    joinedTokens: tokens.join(""),
    sourcesPayload,
    donePayload,
    errorPayload,
    ttftMs,
    totalMs: Date.now() - startedAt,
  };
}

async function runStreamTests() {
  const results = [];
  const createdConversationIds = [];

  try {
    const pdfId = await ensurePdfDocument();

    // a) Grounded streaming question
    const aRes = await callStream({
      question: "What are the six curriculum modules of the LangGraph playlist?",
      documentIds: [pdfId],
    });
    if (aRes.donePayload?.conversationId) {
      createdConversationIds.push(aRes.donePayload.conversationId);
    }

    const firstTokenIdx = aRes.events.indexOf("token");
    const lastTokenIdx = aRes.events.lastIndexOf("token");
    const orderOk =
      aRes.events[0] === "sources" &&
      firstTokenIdx > 0 &&
      aRes.events[aRes.events.length - 1] === "done" &&
      lastTokenIdx < aRes.events.length - 1;
    const concatMatches = aRes.joinedTokens.trim() === aRes.donePayload?.answer?.trim();

    console.log(
      `\n[a] TTFT=${aRes.ttftMs}ms | total=${aRes.totalMs}ms | tokens=${aRes.events.filter((e) => e === "token").length}`
    );
    console.log(`Answer: ${aRes.donePayload?.answer?.replace(/\s+/g, " ")}`);
    recordCheck(
      results,
      "a) Stream grounded question: sources->token(s)->done order & concatenated tokens match final answer",
      orderOk && concatMatches && aRes.donePayload?.grounded === true,
      `ttft=${aRes.ttftMs}ms, total=${aRes.totalMs}ms`
    );

    await sleep(DELAY_MS);

    // b) Out-of-domain refusal stream
    const bRes = await callStream({
      question: "Who invented the World Wide Web and what is the boiling point of water at sea level?",
      documentIds: [pdfId],
    });
    if (bRes.donePayload?.conversationId) {
      createdConversationIds.push(bRes.donePayload.conversationId);
    }

    console.log(`\n[b] TTFT=${bRes.ttftMs}ms | total=${bRes.totalMs}ms | grounded=${bRes.donePayload?.grounded}`);
    recordCheck(
      results,
      "b) Stream refusal question returns exact refusal and grounded=false",
      bRes.donePayload?.grounded === false &&
        bRes.donePayload?.answer === NOT_FOUND_MESSAGE &&
        bRes.sourcesPayload?.sources?.length === 0,
      `ttft=${bRes.ttftMs}ms, total=${bRes.totalMs}ms`
    );

    await sleep(DELAY_MS);

    // c) Conversation auto-created & messages saved with sources jsonb
    const convIdA = aRes.donePayload?.conversationId;
    const convFetch = await fetch(`${BASE_URL}/api/conversations/${convIdA}`);
    const convData = await convFetch.json();
    const msgs = convData.messages || [];
    const savedAssistant = msgs.find((m) => m.role === "assistant");
    recordCheck(
      results,
      "c) Conversation created automatically and user/assistant messages saved with sources jsonb",
      convFetch.status === 200 &&
        msgs.length === 2 &&
        msgs[0].role === "user" &&
        savedAssistant?.grounded === true &&
        Array.isArray(savedAssistant?.sources) &&
        savedAssistant.sources.length > 0,
      `convId=${convIdA}, msgCount=${msgs.length}, sourcesCount=${savedAssistant?.sources?.length}`
    );

    await sleep(DELAY_MS);

    // d) Follow-up question condensing
    const d1 = await callStream({
      question: "What are the core concepts of LangGraph?",
      documentIds: [pdfId],
    });
    const followUpConvId = d1.donePayload?.conversationId;
    if (followUpConvId) createdConversationIds.push(followUpConvId);

    await sleep(DELAY_MS);

    const d2 = await callStream({
      question: "Can you explain the third one in more detail?",
      documentIds: [pdfId],
      conversationId: followUpConvId,
    });
    const standalone = d2.sourcesPayload?.standaloneQuestion || "";
    const d2Answer = d2.donePayload?.answer || "";
    console.log(`\n[d] Follow-up standalone: "${standalone}" | TTFT=${d2.ttftMs}ms`);
    console.log(`Answer: ${d2Answer.replace(/\s+/g, " ")}`);

    recordCheck(
      results,
      "d) Follow-up condenses to standalone mentioning LangGraph and answers grounded about State",
      standalone.toLowerCase().includes("langgraph") &&
        d2.donePayload?.grounded === true &&
        d2Answer.toLowerCase().includes("state"),
      `standalone="${standalone}", ttft=${d2.ttftMs}ms`
    );

    await sleep(DELAY_MS);

    // e) Unsupported follow-up is still refused
    const eRes = await callStream({
      question: "How much does that cost per month in US dollars?",
      documentIds: [pdfId],
      conversationId: followUpConvId,
    });
    console.log(`\n[e] Unsupported follow-up standalone: "${eRes.sourcesPayload?.standaloneQuestion}" | grounded=${eRes.donePayload?.grounded}`);
    recordCheck(
      results,
      "e) Unsupported follow-up question is still refused",
      eRes.donePayload?.grounded === false && eRes.donePayload?.answer === NOT_FOUND_MESSAGE,
      `answer="${eRes.donePayload?.answer}"`
    );

    // f) Conversation CRUD: list, get, patch rename, delete + cascade
    const listRes = await fetch(`${BASE_URL}/api/conversations`);
    const listData = await listRes.json();
    const listed = (listData.conversations || []).some((c) => c.id === followUpConvId);

    const patchRes = await fetch(`${BASE_URL}/api/conversations/${followUpConvId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "LangGraph Deep Dive" }),
    });
    const patchData = await patchRes.json();

    const delRes = await fetch(`${BASE_URL}/api/conversations/${followUpConvId}`, {
      method: "DELETE",
    });
    const afterDelGet = await fetch(`${BASE_URL}/api/conversations/${followUpConvId}`);
    const dbMsgCheck = await query(
      "SELECT COUNT(*)::int AS count FROM messages WHERE conversation_id = $1",
      [followUpConvId]
    );
    const remainingMsgs = dbMsgCheck.rows[0]?.count ?? -1;

    recordCheck(
      results,
      "f) Conversations CRUD (GET list/detail, PATCH rename, DELETE cascade)",
      listRes.status === 200 &&
        listed &&
        patchRes.status === 200 &&
        patchData.conversation?.title === "LangGraph Deep Dive" &&
        delRes.status === 200 &&
        afterDelGet.status === 404 &&
        remainingMsgs === 0,
      `remainingMsgs=${remainingMsgs}`
    );

    await sleep(DELAY_MS);

    // g) Mid-stream abort does not crash server
    const gRes = await callStream(
      {
        question: "Summarize the six learning steps and all career roles in detail.",
        documentIds: [pdfId],
      },
      { abortAfterFirstToken: true }
    );
    if (gRes.sourcesPayload && !gRes.donePayload) {
      // Find and clean up any newly created conversation from the aborted stream
      const latestList = await (await fetch(`${BASE_URL}/api/conversations`)).json();
      for (const c of latestList.conversations || []) {
        if (c.title.startsWith("Summarize the six learning steps")) {
          createdConversationIds.push(c.id);
        }
      }
    }
    const healthAfterAbort = await fetch(`${BASE_URL}/health`);
    recordCheck(
      results,
      "g) Aborting mid-stream leaves server healthy",
      healthAfterAbort.status === 200 && gRes.events.includes("sources"),
      `events=${gRes.events.join(",")}, health=${healthAfterAbort.status}`
    );
  } finally {
    for (const id of createdConversationIds) {
      await fetch(`${BASE_URL}/api/conversations/${id}`, { method: "DELETE" }).catch(() => {});
    }
    await closePool();
  }

  if (results.some((ok) => !ok)) {
    process.exitCode = 1;
  }
}

runStreamTests().catch((err) => {
  console.error("FAIL: Stream test error:", err.message);
  process.exitCode = 1;
});
