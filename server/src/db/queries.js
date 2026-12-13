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
 * Inserts a document metadata row and returns the created record.
 */
export async function insertDocument({ filename, mimeType, pageCount = 0, chunkCount = 0 }) {
  const sql = `
    INSERT INTO documents (filename, mime_type, page_count, chunk_count)
    VALUES ($1, $2, $3, $4)
    RETURNING id, filename, mime_type, page_count, chunk_count, created_at;
  `;
  const result = await query(sql, [filename, mimeType, pageCount, chunkCount]);
  return result.rows[0];
}

/**
 * Inserts all chunks for a document in batched multi-row inserts inside a single transaction.
 */
export async function insertChunks(documentId, chunks) {
  if (!chunks?.length) return 0;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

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
