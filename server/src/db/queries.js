import { pool, query } from "./pool.js";

const INSERT_BATCH_SIZE = 100;

/**
 * Formats a numeric embedding array into pgvector literal syntax: "[0.1,0.2,...]".
 */
export function toVectorLiteral(embedding) {
  if (!Array.isArray(embedding) || embedding.length === 0) {
    throw new Error("Embedding must be a non-empty array.");
  }
  return `[${embedding.join(",")}]`;
}

/**
 * Looks up an existing document by SHA-256 content hash to prevent duplicate ingestion.
 */
export async function findDocumentByHash(contentHash) {
  const sql = `
    SELECT id, filename, mime_type, content_hash, page_count, chunk_count, created_at
    FROM documents
    WHERE content_hash = $1
    LIMIT 1;
  `;
  const result = await query(sql, [contentHash]);
  return result.rows[0] || null;
}

/**
 * Inserts a document metadata row and returns the created record.
 */
export async function insertDocument({
  filename,
  mimeType,
  contentHash = null,
  pageCount = 0,
  chunkCount = 0,
}) {
  const sql = `
    INSERT INTO documents (filename, mime_type, content_hash, page_count, chunk_count)
    VALUES ($1, $2, $3, $4, $5)
    RETURNING id, filename, mime_type, content_hash, page_count, chunk_count, created_at;
  `;
  const result = await query(sql, [filename, mimeType, contentHash, pageCount, chunkCount]);
  return result.rows[0];
}

async function insertChunksWithClient(client, documentId, chunks) {
  let inserted = 0;
  for (let i = 0; i < chunks.length; i += INSERT_BATCH_SIZE) {
    const batch = chunks.slice(i, i + INSERT_BATCH_SIZE);
    const values = [];
    const placeholders = [];

    batch.forEach((chunk, idx) => {
      const base = idx * 5;
      placeholders.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}::vector)`
      );
      values.push(
        documentId,
        chunk.chunkIndex,
        chunk.pageNumber,
        chunk.content,
        toVectorLiteral(chunk.embedding)
      );
    });

    const sql = `
      INSERT INTO chunks (document_id, chunk_index, page_number, content, embedding)
      VALUES ${placeholders.join(", ")};
    `;
    await client.query(sql, values);
    inserted += batch.length;
  }
  return inserted;
}

/**
 * Inserts all chunks for an existing document inside a transaction.
 */
export async function insertChunks(documentId, chunks) {
  if (!chunks?.length) return 0;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const inserted = await insertChunksWithClient(client, documentId, chunks);
    await client.query("COMMIT");
    return inserted;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Atomically inserts a document and all of its embedded chunks in a single transaction.
 * If any chunk insert fails, the document row is rolled back too.
 */
export async function saveDocumentWithChunks(docData, chunks) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const docSql = `
      INSERT INTO documents (filename, mime_type, content_hash, page_count, chunk_count)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING id, filename, mime_type, content_hash, page_count, chunk_count, created_at;
    `;
    const docRes = await client.query(docSql, [
      docData.filename,
      docData.mimeType,
      docData.contentHash,
      docData.pageCount,
      docData.chunkCount,
    ]);
    const document = docRes.rows[0];

    await insertChunksWithClient(client, document.id, chunks);
    await client.query("COMMIT");
    return document;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Lists uploaded documents ordered newest-first.
 */
export async function listDocuments() {
  const sql = `
    SELECT id, filename, mime_type, page_count, chunk_count, created_at
    FROM documents
    ORDER BY created_at DESC, id DESC;
  `;
  const result = await query(sql);
  return result.rows;
}

/**
 * Checks whether at least one document exists (optionally restricted to documentIds).
 */
export async function hasMatchingDocuments(documentIds = null) {
  const hasFilter = Array.isArray(documentIds) && documentIds.length > 0;
  const sql = hasFilter
    ? "SELECT EXISTS (SELECT 1 FROM documents WHERE id = ANY($1::bigint[])) AS has_docs;"
    : "SELECT EXISTS (SELECT 1 FROM documents) AS has_docs;";
  const params = hasFilter ? [documentIds] : [];
  const result = await query(sql, params);
  return Boolean(result.rows[0]?.has_docs);
}

/**
 * Returns total chunks currently stored across all documents (for Neon storage protection).
 */
export async function getTotalChunkCount() {
  const result = await query(
    "SELECT COALESCE(SUM(chunk_count), 0)::int AS total FROM documents;"
  );
  return Number(result.rows[0]?.total ?? 0);
}

/**
 * Deletes a document by ID (child chunks are removed automatically via ON DELETE CASCADE).
 */
export async function deleteDocument(id) {
  const sql = `
    DELETE FROM documents
    WHERE id = $1
    RETURNING id, filename;
  `;
  const result = await query(sql, [id]);
  return result.rows[0] || null;
}

/**
 * Returns active document filenames (scoped to documentIds when provided) in deterministic order.
 */
export async function getDocumentFilenames(documentIds = null) {
  const hasFilter = Array.isArray(documentIds) && documentIds.length > 0;
  const sql = hasFilter
    ? "SELECT filename FROM documents WHERE id = ANY($1::bigint[]) ORDER BY id ASC;"
    : "SELECT filename FROM documents ORDER BY id ASC;";
  const params = hasFilter ? [documentIds] : [];
  const result = await query(sql, params);
  return result.rows.map((r) => r.filename);
}

/**
 * Finds the top-k most similar chunks using pgvector's cosine distance operator (<=>).
 * Returns similarity = 1 - distance alongside document filename and page number.
 */
export async function searchChunks(queryEmbedding, k = 4, documentIds = null) {
  const vectorLiteral = toVectorLiteral(queryEmbedding);
  const hasFilter = Array.isArray(documentIds) && documentIds.length > 0;

  const params = hasFilter
    ? [vectorLiteral, k, documentIds]
    : [vectorLiteral, k];

  const whereClause = hasFilter ? "WHERE c.document_id = ANY($3::bigint[])" : "";

  // Ordering directly by (embedding <=> query) lets PostgreSQL use the HNSW cosine index.
  const sql = `
    SELECT
      c.id,
      c.document_id AS "documentId",
      d.filename,
      c.chunk_index AS "chunkIndex",
      c.page_number AS "pageNumber",
      c.content,
      1 - (c.embedding <=> $1::vector) AS similarity
    FROM chunks c
    JOIN documents d ON d.id = c.document_id
    ${whereClause}
    ORDER BY c.embedding <=> $1::vector ASC
    LIMIT $2;
  `;

  const result = await query(sql, params);
  return result.rows;
}

/**
 * Fetches up to perDocLimit closest chunks for EACH active document so one dense PDF
 * cannot crowd out smaller documents in multi-document searches.
 */
export async function searchChunksBalancedCandidates(
  queryEmbedding,
  perDocLimit = 4,
  documentIds = null
) {
  const vectorLiteral = toVectorLiteral(queryEmbedding);
  const hasFilter = Array.isArray(documentIds) && documentIds.length > 0;
  const params = hasFilter ? [vectorLiteral, perDocLimit, documentIds] : [vectorLiteral, perDocLimit];
  const docWhere = hasFilter ? "WHERE id = ANY($3::bigint[])" : "";

  const sql = `
    SELECT sub.*
    FROM (
      SELECT id, filename
      FROM documents
      ${docWhere}
    ) d
    CROSS JOIN LATERAL (
      SELECT
        c.id,
        c.document_id AS "documentId",
        d.filename,
        c.chunk_index AS "chunkIndex",
        c.page_number AS "pageNumber",
        c.content,
        1 - (c.embedding <=> $1::vector) AS similarity
      FROM chunks c
      WHERE c.document_id = d.id
      ORDER BY c.embedding <=> $1::vector ASC
      LIMIT $2
    ) sub
    ORDER BY sub.similarity DESC;
  `;

  const result = await query(sql, params);
  return result.rows;
}

/**
 * Lists all conversations ordered by most recently updated first.
 */
export async function listConversations() {
  const sql = `
    SELECT id, title, created_at, updated_at
    FROM conversations
    ORDER BY updated_at DESC, created_at DESC;
  `;
  const result = await query(sql);
  return result.rows;
}

/**
 * Creates a new conversation row and returns it.
 */
export async function createConversation(title = "New chat") {
  const cleanTitle = (title || "").trim() || "New chat";
  const sql = `
    INSERT INTO conversations (title)
    VALUES ($1)
    RETURNING id, title, created_at, updated_at;
  `;
  const result = await query(sql, [cleanTitle]);
  return result.rows[0];
}

/**
 * Fetches a single conversation and all of its messages in chronological order.
 */
export async function getConversationWithMessages(conversationId) {
  const convRes = await query(
    `SELECT id, title, created_at, updated_at FROM conversations WHERE id = $1;`,
    [conversationId]
  );
  const conversation = convRes.rows[0];
  if (!conversation) return null;

  const msgRes = await query(
    `SELECT
       id,
       conversation_id AS "conversationId",
       role,
       content,
       grounded,
       sources,
       created_at AS "createdAt"
     FROM messages
     WHERE conversation_id = $1
     ORDER BY created_at ASC, id ASC;`,
    [conversationId]
  );

  return {
    conversation,
    messages: msgRes.rows.map((row) => ({
      ...row,
      id: Number(row.id),
      sources: row.sources || [],
    })),
  };
}

/**
 * Fetches the last N messages of a conversation in chronological order for follow-up context.
 */
export async function getRecentMessages(conversationId, limit = 4) {
  const sql = `
    SELECT id, role, content
    FROM messages
    WHERE conversation_id = $1
    ORDER BY created_at DESC, id DESC
    LIMIT $2;
  `;
  const result = await query(sql, [conversationId, limit]);
  return result.rows.reverse();
}

/**
 * Updates a conversation's title and bumps updated_at.
 */
export async function renameConversation(conversationId, title) {
  const sql = `
    UPDATE conversations
    SET title = $2, updated_at = NOW()
    WHERE id = $1
    RETURNING id, title, created_at, updated_at;
  `;
  const result = await query(sql, [conversationId, title]);
  return result.rows[0] || null;
}

/**
 * Deletes a conversation by ID (messages cascade via ON DELETE CASCADE).
 */
export async function deleteConversation(conversationId) {
  const sql = `
    DELETE FROM conversations
    WHERE id = $1
    RETURNING id;
  `;
  const result = await query(sql, [conversationId]);
  return result.rows[0] || null;
}

/**
 * Inserts a message into a conversation and bumps conversation.updated_at atomically.
 */
export async function insertMessage({
  conversationId,
  role,
  content,
  grounded = null,
  sources = null,
}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const msgRes = await client.query(
      `INSERT INTO messages (conversation_id, role, content, grounded, sources)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       RETURNING
         id,
         conversation_id AS "conversationId",
         role,
         content,
         grounded,
         sources,
         created_at AS "createdAt";`,
      [
        conversationId,
        role,
        content,
        grounded,
        sources ? JSON.stringify(sources) : null,
      ]
    );
    await client.query(
      `UPDATE conversations SET updated_at = NOW() WHERE id = $1;`,
      [conversationId]
    );
    await client.query("COMMIT");

    const row = msgRes.rows[0];
    return {
      ...row,
      id: Number(row.id),
      sources: row.sources || [],
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
