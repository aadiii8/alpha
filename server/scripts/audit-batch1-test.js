import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { closePool, query } from "../src/db/pool.js";
import {
  createConversation,
  deleteConversation,
  getConversationWithMessages,
  getDocumentFilenames,
  insertMessage,
  searchChunksBalancedCandidates,
} from "../src/db/queries.js";
import { selectBalancedChunks } from "../src/services/retriever.js";
import { condenseQuestion } from "../src/services/condense.js";

let passed = 0;
function pass(msg) {
  passed += 1;
  console.log(`PASS: ${msg}`);
}

const createdConvs = [];
const app = createApp();
const server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const baseUrl = `http://127.0.0.1:${server.address().port}`;

try {
  // Check Fix 3a: selectBalancedChunks prevents single-doc crowding
  const crowded = [
    { id: 1, documentId: 10, similarity: 0.85 },
    { id: 2, documentId: 10, similarity: 0.84 },
    { id: 3, documentId: 10, similarity: 0.83 },
    { id: 4, documentId: 10, similarity: 0.82 },
    { id: 5, documentId: 10, similarity: 0.81 },
    { id: 6, documentId: 20, similarity: 0.75 },
    { id: 7, documentId: 30, similarity: 0.72 },
  ];
  const balanced = selectBalancedChunks(crowded, 5);
  assert.equal(balanced.length, 5);
  const docSet = new Set(balanced.map((c) => c.documentId));
  assert.deepEqual([...docSet].sort((a, b) => a - b), [10, 20, 30]);
  pass("Fix 3a) selectBalancedChunks guarantees representation for every matching document in top-k");

  // Check Fix 3b: SQL CROSS JOIN LATERAL runs cleanly against real PostgreSQL (0 Gemini calls), both unfiltered and filtered
  const unitVec = Array.from({ length: 768 }, (_, i) => (i === 0 ? 1 : 0));
  const lateralRows = await searchChunksBalancedCandidates(unitVec, 2);
  assert.ok(Array.isArray(lateralRows));
  const filenames = await getDocumentFilenames();
  assert.ok(filenames.length >= 1, "Expected at least 1 document in DB for checks");
  const firstDocId = Number(lateralRows[0].documentId);
  const filteredRows = await searchChunksBalancedCandidates(unitVec, 2, [firstDocId]);
  assert.ok(filteredRows.length > 0 && filteredRows.every((r) => Number(r.documentId) === firstDocId));
  pass(`Fix 3b) searchChunksBalancedCandidates SQL runs cleanly unfiltered (${lateralRows.length} rows across ${filenames.length} docs) & filtered (${filteredRows.length} rows for doc ${firstDocId})`);

  // Check Fix 2: condenseQuestion receives active selectedFilenames
  let capturedPrompt = "";
  const rewritten = await condenseQuestion(
    [
      { role: "user", content: "Whose resume is this?" },
      { role: "assistant", content: "Bhavesh Kushwaha." },
    ],
    "What are in these selected PDFs?",
    {
      selectedFilenames: ["attention.pdf", "rag.pdf"],
      providersOverride: [
        {
          name: "Mock",
          generate: async (prompt) => {
            capturedPrompt = prompt;
            return "What are the main topics in attention.pdf and rag.pdf?";
          },
        },
      ],
    }
  );
  assert.ok(capturedPrompt.includes("<selected_documents>\nattention.pdf, rag.pdf\n</selected_documents>"));
  assert.equal(rewritten, "What are the main topics in attention.pdf and rag.pdf?");
  pass("Fix 2) condenseQuestion includes active <selected_documents> to stop old-chat hijack");

  // Check Fix 1a: skipUserInsert reuses pending user row instead of inserting duplicate on Retry
  const conv = await createConversation("Retry Dedupe Check");
  createdConvs.push(conv.id);
  await insertMessage({
    conversationId: conv.id,
    role: "user",
    content: "Tell me something completely unrelated like unicorn moon prices",
  });

  // Trigger a deterministic threshold refusal via /api/chat/stream with skipUserInsert=true (uses 1 embed call, 0 LLM calls)
  const retryRes = await fetch(`${baseUrl}/api/chat/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      conversationId: conv.id,
      question: "Tell me something completely unrelated like unicorn moon prices",
      skipUserInsert: true,
    }),
  });
  assert.equal(retryRes.status, 200);
  const sseText = await retryRes.text();
  assert.ok(sseText.includes('"conversationId"'), "Expected conversationId inside SSE events");
  const sourcesLine = sseText
    .split("\n")
    .find((l) => l.startsWith("data:") && l.includes('"standaloneQuestion"'));
  assert.ok(sourcesLine, "Expected sources frame with conversationId");
  const sourcesData = JSON.parse(sourcesLine.slice(5).trim());
  assert.equal(sourcesData.conversationId, conv.id);

  const afterRetry = await getConversationWithMessages(conv.id);
  const userMsgs = afterRetry.messages.filter((m) => m.role === "user");
  const assistantMsgs = afterRetry.messages.filter((m) => m.role === "assistant");
  assert.equal(userMsgs.length, 1, `Expected 1 user message after retry, got ${userMsgs.length}`);
  assert.equal(assistantMsgs.length, 1, "Expected 1 assistant refusal message saved");
  pass("Fix 1a) Retry with skipUserInsert reuses existing user row (no duplicate) & emits conversationId in sources event");

  console.log(`\nBatch 1 Verification: ${passed}/4 checks passed!`);
} finally {
  for (const id of createdConvs) {
    await deleteConversation(id).catch(() => {});
  }
  await new Promise((r) => server.close(r));
  await closePool();
}
