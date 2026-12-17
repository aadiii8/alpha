import assert from "node:assert/strict";
import http from "node:http";
import { createApp } from "../src/app.js";
import { closePool } from "../src/db/pool.js";
import { chunkPages } from "../src/services/chunker.js";
import { parseDocument } from "../src/services/parser.js";
import { isNotFoundResponse } from "../src/services/llm.js";
import { streamOpenAiCompatible } from "../src/config/openaiCompatible.js";

let passed = 0;
function pass(msg) {
  passed += 1;
  console.log(`PASS: ${msg}`);
}

const app = createApp();
const server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const baseUrl = `http://127.0.0.1:${server.address().port}`;

try {
  // 1. Corrupt PDF & DOCX return clean 422 instead of 500
  const badPdfForm = new FormData();
  badPdfForm.append(
    "file",
    new Blob([Buffer.from("%PDF-corrupted-bytes", "utf8")], { type: "application/pdf" }),
    "corrupt.pdf"
  );
  const badPdfRes = await fetch(`${baseUrl}/api/documents`, { method: "POST", body: badPdfForm });
  assert.equal(badPdfRes.status, 422);
  pass("1) Corrupted PDF upload returns clean HTTP 422 instead of 500");

  const badDocxForm = new FormData();
  badDocxForm.append(
    "file",
    new Blob([Buffer.from("not-a-valid-zip", "utf8")], { type: "application/zip" }),
    "corrupt.docx"
  );
  const badDocxRes = await fetch(`${baseUrl}/api/documents`, { method: "POST", body: badDocxForm });
  assert.equal(badDocxRes.status, 422);
  pass("2) Corrupted DOCX (with Windows application/zip MIME) parses & fails cleanly with HTTP 422");

  // 2b. Windows MIME types (application/x-pdf, text/markdown) pass resolveDocumentKind
  const txtPages = await parseDocument({
    buffer: Buffer.from("Hello markdown text", "utf8"),
    filename: "notes.txt",
    mimeType: "text/markdown; charset=utf-8",
  });
  assert.equal(txtPages.length, 1);
  pass("3) parseDocument handles Windows/UTF-8 MIME variants cleanly");

  // 3. Unsafe bigint document IDs return 400 instead of 500
  const delBigRes = await fetch(`${baseUrl}/api/documents/99999999999999999999`, { method: "DELETE" });
  assert.equal(delBigRes.status, 400);
  const chatBigRes = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: "Hello", documentIds: [99999999999999999999] }),
  });
  assert.equal(chatBigRes.status, 400);
  pass("4) Unsafe bigint document IDs in DELETE & chat reject cleanly with HTTP 400");

  // 4. Chunker clamps overlap >= chunkSize cleanly
  const chunks = chunkPages(
    [{ pageNumber: 1, text: "Alpha sentence test. ".repeat(40) }],
    { chunkSize: 120, overlap: 999 }
  );
  assert.ok(chunks.length >= 4 && chunks.length < 30, `Unexpected chunk count: ${chunks.length}`);
  pass(`5) chunkPages clamps excessive overlap safely (${chunks.length} chunks)`);

  // 5. Refusal normalizer catches quoted/no-period refusals
  assert.equal(isNotFoundResponse(' "I could not find this in the document" '), true);
  assert.equal(isNotFoundResponse("Found in doc.pdf (doc.pdf, p. 1)"), false);
  pass("6) isNotFoundResponse handles punctuation/quote variants without false positives");

  // 6. OpenAI-compatible SSE trailing buffer without final newline
  const sseMock = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write('data: {"choices":[{"delta":{"content":"First "}}]}\n\n');
    res.end('data: {"choices":[{"delta":{"content":"Second"}}]}'); // No trailing newline or [DONE]
  });
  await new Promise((resolve) => sseMock.listen(0, "127.0.0.1", resolve));
  const mockUrl = `http://127.0.0.1:${sseMock.address().port}`;
  try {
    let streamed = "";
    const out = await streamOpenAiCompatible(
      { id: "mock", name: "Mock", endpoint: mockUrl, apiKey: "k", model: "m" },
      "hi",
      { onToken: (t) => { streamed += t; } }
    );
    assert.equal(out, "First Second");
    assert.equal(streamed, "First Second");
    pass("7) streamOpenAiCompatible flushes trailing SSE frame without final newline");
  } finally {
    await new Promise((resolve) => sseMock.close(resolve));
  }

  console.log(`\nBugfix Verification: ${passed}/7 checks passed!`);
} finally {
  await new Promise((resolve) => server.close(resolve));
  await closePool();
}
