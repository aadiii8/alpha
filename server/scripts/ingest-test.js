import fs from "node:fs/promises";
import { env } from "../src/config/env.js";
import { closePool, query } from "../src/db/pool.js";
import { searchChunks } from "../src/db/queries.js";
import { embedQuery } from "../src/services/embedder.js";

const BASE_URL = `http://localhost:${env.port}`;
const TEST_PDF_PATH = "D:\\vibecoding\\test-docs\\ai_conversation_export.pdf";

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Builds a minimal uncompressed ZIP archive in memory so we can generate a valid .docx
 * test fixture using only Node built-ins (no extra packages).
 */
function buildStoredZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const dataBuf = Buffer.from(data, "utf8");
    const crc = crc32(dataBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function createSampleDocxBuffer(paragraphText) {
  const escaped = paragraphText
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>${escaped}</w:t></w:r></w:p>
  </w:body>
</w:document>`;

  return buildStoredZip([
    { name: "[Content_Types].xml", data: contentTypes },
    { name: "_rels/.rels", data: rels },
    { name: "word/document.xml", data: documentXml },
  ]);
}

async function uploadFile(buffer, filename, mimeType) {
  const form = new FormData();
  const blob = new Blob([buffer], { type: mimeType });
  form.append("file", blob, filename);

  const response = await fetch(`${BASE_URL}/api/documents`, {
    method: "POST",
    body: form,
  });
  const body = await response.json();
  return { status: response.status, body };
}

function recordCheck(results, label, passed, detail = "") {
  const prefix = passed ? "PASS" : "FAIL";
  const suffix = detail ? ` (${detail})` : "";
  console.log(`${prefix}: ${label}${suffix}`);
  results.push(passed);
}

async function runIngestTests() {
  const results = [];
  const createdIds = [];
  let hadExistingPdf = false;

  try {
    // Ensure a clean starting state if ai_conversation_export.pdf is already present from earlier tests.
    const existingListRes = await fetch(`${BASE_URL}/api/documents`);
    const existingDocs = (await existingListRes.json()).documents || [];
    const preExistingPdf = existingDocs.find((d) => d.filename === "ai_conversation_export.pdf");
    if (preExistingPdf) {
      hadExistingPdf = true;
      await fetch(`${BASE_URL}/api/documents/${preExistingPdf.id}`, { method: "DELETE" });
    }

    // a) Upload test PDF
    const pdfBuffer = await fs.readFile(TEST_PDF_PATH);
    const pdfRes = await uploadFile(pdfBuffer, "ai_conversation_export.pdf", "application/pdf");
    const pdfDoc = pdfRes.body?.document;
    if (pdfDoc?.id) createdIds.push(pdfDoc.id);

    recordCheck(
      results,
      "a) Upload ai_conversation_export.pdf -> 201, page_count=3, chunk_count=11",
      pdfRes.status === 201 && pdfDoc?.page_count === 3 && pdfDoc?.chunk_count === 11,
      `status=${pdfRes.status}, id=${pdfDoc?.id}, pages=${pdfDoc?.page_count}, chunks=${pdfDoc?.chunk_count}`
    );

    // b) Duplicate upload -> 409
    const dupRes = await uploadFile(pdfBuffer, "ai_conversation_export.pdf", "application/pdf");
    recordCheck(
      results,
      "b) Duplicate upload returns 409 with existingId",
      dupRes.status === 409 && String(dupRes.body?.existingId) === String(pdfDoc?.id),
      `status=${dupRes.status}, existingId=${dupRes.body?.existingId}`
    );

    // c) Upload small .txt
    const txtContent = `Alpha Test Note ${Date.now()}\n\nRAG grounds answers using retrieved document chunks.`;
    const txtRes = await uploadFile(Buffer.from(txtContent, "utf8"), "sample-note.txt", "text/plain");
    const txtDoc = txtRes.body?.document;
    if (txtDoc?.id) createdIds.push(txtDoc.id);

    recordCheck(
      results,
      "c) Upload small .txt -> 201",
      txtRes.status === 201 && txtDoc?.page_count >= 1 && txtDoc?.chunk_count >= 1,
      `status=${txtRes.status}, id=${txtDoc?.id}, pages=${txtDoc?.page_count}, chunks=${txtDoc?.chunk_count}`
    );

    // d) Upload small .docx
    const docxBuffer = createSampleDocxBuffer(
      `Alpha DOCX Test ${Date.now()}: pgvector enables fast cosine similarity search in PostgreSQL.`
    );
    const docxRes = await uploadFile(
      docxBuffer,
      "sample-doc.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    const docxDoc = docxRes.body?.document;
    if (docxDoc?.id) createdIds.push(docxDoc.id);

    recordCheck(
      results,
      "d) Upload small .docx -> 201",
      docxRes.status === 201 && docxDoc?.page_count >= 1 && docxDoc?.chunk_count >= 1,
      `status=${docxRes.status}, id=${docxDoc?.id}, pages=${docxDoc?.page_count}, chunks=${docxDoc?.chunk_count}`
    );

    // e) Reject unsupported .exe / .png -> 400 or 415
    const exeRes = await uploadFile(
      Buffer.from("MZ-fake-binary", "utf8"),
      "program.exe",
      "application/octet-stream"
    );
    recordCheck(
      results,
      "e) Unsupported file (.exe) rejected with 400 or 415",
      exeRes.status === 400 || exeRes.status === 415,
      `status=${exeRes.status}`
    );

    // f) Reject empty file -> 400
    const emptyRes = await uploadFile(Buffer.alloc(0), "empty.txt", "text/plain");
    recordCheck(
      results,
      "f) Empty file rejected with 400",
      emptyRes.status === 400,
      `status=${emptyRes.status}`
    );

    // g) GET /api/documents lists uploaded docs with expected counts
    const listHttp = await fetch(`${BASE_URL}/api/documents`);
    const listBody = await listHttp.json();
    const docs = listBody?.documents || [];
    const foundPdf = docs.find((d) => String(d.id) === String(pdfDoc?.id));
    const foundTxt = docs.find((d) => String(d.id) === String(txtDoc?.id));
    const foundDocx = docs.find((d) => String(d.id) === String(docxDoc?.id));

    recordCheck(
      results,
      "g) GET /api/documents lists PDF, TXT, DOCX with matching counts",
      listHttp.status === 200 &&
        foundPdf?.chunk_count === 11 &&
        foundTxt?.chunk_count >= 1 &&
        foundDocx?.chunk_count >= 1,
      `status=${listHttp.status}, totalListed=${docs.length}`
    );

    // h) Verify DB chunk rows & 768-dim embeddings
    const dbCheck = await query(
      `SELECT COUNT(*)::int AS count, MIN(vector_dims(embedding))::int AS min_dims, MAX(vector_dims(embedding))::int AS max_dims
       FROM chunks WHERE document_id = $1`,
      [pdfDoc?.id]
    );
    const dbRow = dbCheck.rows[0];
    recordCheck(
      results,
      "h) DB chunks exist with 768-dim embeddings",
      dbRow?.count === 11 && dbRow?.min_dims === 768 && dbRow?.max_dims === 768,
      `count=${dbRow?.count}, dims=${dbRow?.min_dims}..${dbRow?.max_dims}`
    );

    // Retrieval sanity check
    const queryVec = await embedQuery("What are the core concepts of LangGraph?");
    const topMatches = await searchChunks(queryVec, 4, [pdfDoc?.id]);
    const top = topMatches[0];
    recordCheck(
      results,
      "Retrieval sanity check: top match is page 1 of ai_conversation_export.pdf",
      top?.filename === "ai_conversation_export.pdf" && Number(top?.pageNumber) === 1,
      `filename=${top?.filename}, page=${top?.pageNumber}, similarity=${Number(top?.similarity).toFixed(4)}`
    );

    // i) DELETE /api/documents/:id -> 200 and cascades chunks
    const delHttp = await fetch(`${BASE_URL}/api/documents/${pdfDoc?.id}`, {
      method: "DELETE",
    });
    const delBody = await delHttp.json();
    const afterDelCheck = await query(
      "SELECT COUNT(*)::int AS count FROM chunks WHERE document_id = $1",
      [pdfDoc?.id]
    );
    const remainingChunks = afterDelCheck.rows[0]?.count ?? -1;

    const missingDelHttp = await fetch(`${BASE_URL}/api/documents/${pdfDoc?.id}`, {
      method: "DELETE",
    });

    recordCheck(
      results,
      "i) DELETE /api/documents/:id -> 200, cascade deletes chunks, 404 when missing",
      delHttp.status === 200 &&
        delBody?.deleted === true &&
        remainingChunks === 0 &&
        missingDelHttp.status === 404,
      `delStatus=${delHttp.status}, remainingChunks=${remainingChunks}, missingStatus=${missingDelHttp.status}`
    );
  } finally {
    // Clean up all test rows created during this run.
    for (const id of createdIds) {
      await fetch(`${BASE_URL}/api/documents/${id}`, { method: "DELETE" }).catch(() => {});
    }
    // Restore sample PDF if it existed before the test so UI / chat tests stay ready.
    if (hadExistingPdf) {
      const pdfBuf = await fs.readFile(TEST_PDF_PATH).catch(() => null);
      if (pdfBuf) {
        await uploadFile(pdfBuf, "ai_conversation_export.pdf", "application/pdf").catch(() => {});
      }
    }
    await closePool();
  }

  if (results.some((ok) => !ok)) {
    process.exitCode = 1;
  }
}

runIngestTests().catch((err) => {
  console.error("FAIL: Ingest test script error:", err.message);
  process.exitCode = 1;
});
