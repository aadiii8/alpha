import pg from "pg";
import { env } from "../src/config/env.js";
import { closePool, pool, resolveSslConfig } from "../src/db/pool.js";

const { Pool } = pg;
const CHUNK_BATCH_SIZE = 100;

async function copyFromNeon() {
  if (!env.neonDatabaseUrl) {
    throw new Error(
      "Missing NEON_DATABASE_URL in server/.env. Copy your Neon URL into NEON_DATABASE_URL first."
    );
  }

  if (env.neonDatabaseUrl === env.databaseUrl) {
    throw new Error(
      "NEON_DATABASE_URL and DATABASE_URL are identical. Set DATABASE_URL to your local database first."
    );
  }

  const sourcePool = new Pool({
    connectionString: env.neonDatabaseUrl,
    ssl: resolveSslConfig(env.neonDatabaseUrl, true),
    max: 2,
    connectionTimeoutMillis: 15000,
  });

  try {
    // 1. Read-only count & fetch from Neon (source data stays completely untouched).
    const srcDocCountRes = await sourcePool.query("SELECT COUNT(*)::int AS count FROM documents;");
    const srcChunkCountRes = await sourcePool.query("SELECT COUNT(*)::int AS count FROM chunks;");
    const srcDocCount = srcDocCountRes.rows[0]?.count ?? 0;
    const srcChunkCount = srcChunkCountRes.rows[0]?.count ?? 0;

    console.log(`Source (Neon): documents=${srcDocCount}, chunks=${srcChunkCount}`);

    const docsRes = await sourcePool.query(`
      SELECT id, filename, mime_type, content_hash, page_count, chunk_count, created_at
      FROM documents
      ORDER BY id ASC;
    `);
    const docs = docsRes.rows;

    // Fetch chunks in ascending ID order so vectors copy cleanly without calling Gemini.
    const chunksRes = await sourcePool.query(`
      SELECT id, document_id, chunk_index, page_number, content, embedding::text AS embedding_text, created_at
      FROM chunks
      ORDER BY id ASC;
    `);
    const chunks = chunksRes.rows;

    // 2. Write atomically into local PostgreSQL (clearing only documents & chunks, keeping chat history untouched).
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      await client.query("DELETE FROM chunks;");
      await client.query("DELETE FROM documents;");

      for (const d of docs) {
        await client.query(
          `INSERT INTO documents (id, filename, mime_type, content_hash, page_count, chunk_count, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7);`,
          [d.id, d.filename, d.mime_type, d.content_hash, d.page_count, d.chunk_count, d.created_at]
        );
      }

      for (let i = 0; i < chunks.length; i += CHUNK_BATCH_SIZE) {
        const batch = chunks.slice(i, i + CHUNK_BATCH_SIZE);
        const values = [];
        const placeholders = [];

        batch.forEach((c, idx) => {
          const base = idx * 7;
          placeholders.push(
            `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}::vector, $${base + 7})`
          );
          values.push(
            c.id,
            c.document_id,
            c.chunk_index,
            c.page_number,
            c.content,
            c.embedding_text,
            c.created_at
          );
        });

        await client.query(
          `INSERT INTO chunks (id, document_id, chunk_index, page_number, content, embedding, created_at)
           VALUES ${placeholders.join(", ")};`,
          values
        );
      }

      // Sync serial sequences so future uploads get IDs higher than any copied rows.
      await client.query(`
        SELECT setval(
          pg_get_serial_sequence('documents', 'id'),
          COALESCE((SELECT MAX(id) FROM documents), 1),
          (SELECT COUNT(*) > 0 FROM documents)
        );
      `);
      await client.query(`
        SELECT setval(
          pg_get_serial_sequence('chunks', 'id'),
          COALESCE((SELECT MAX(id) FROM chunks), 1),
          (SELECT COUNT(*) > 0 FROM chunks)
        );
      `);

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    const tgtDocCountRes = await pool.query("SELECT COUNT(*)::int AS count FROM documents;");
    const tgtChunkCountRes = await pool.query("SELECT COUNT(*)::int AS count FROM chunks;");
    const tgtDocCount = tgtDocCountRes.rows[0]?.count ?? 0;
    const tgtChunkCount = tgtChunkCountRes.rows[0]?.count ?? 0;

    console.log(`Target (Local): documents=${tgtDocCount}, chunks=${tgtChunkCount}`);
    console.log("Conversations and messages were NOT copied (clean demo chat history preserved).");

    if (srcDocCount !== tgtDocCount || srcChunkCount !== tgtChunkCount) {
      throw new Error("Row count mismatch between Neon source and local target.");
    }
    console.log("PASS: Copied documents and chunks from Neon to local DB with 0 embedding calls.");
  } finally {
    await sourcePool.end();
    await closePool();
  }
}

copyFromNeon().catch((err) => {
  console.error("FAIL: db:copy-from-neon error:", err.message);
  process.exitCode = 1;
});
