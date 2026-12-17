CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS documents (
  id BIGSERIAL PRIMARY KEY,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  content_hash TEXT,
  page_count INTEGER NOT NULL DEFAULT 0,
  chunk_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Idempotent column addition for databases migrated before Phase 4.
ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS content_hash TEXT;

-- Prevents storing duplicate copies of the exact same uploaded file.
CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_content_hash
  ON documents (content_hash)
  WHERE content_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS chunks (
  id BIGSERIAL PRIMARY KEY,
  document_id BIGINT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  page_number INTEGER NOT NULL DEFAULT 1,
  content TEXT NOT NULL,
  embedding VECTOR(768) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Speeds up document-scoped deletions and filtering.
CREATE INDEX IF NOT EXISTS idx_chunks_document_id
  ON chunks (document_id);

-- HNSW index with cosine distance (<=>) for fast approximate top-k vector retrieval.
CREATE INDEX IF NOT EXISTS idx_chunks_embedding_hnsw
  ON chunks USING hnsw (embedding vector_cosine_ops);

-- Persistent chat history tables (added in Phase 8)
CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL DEFAULT 'New chat',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS messages (
  id BIGSERIAL PRIMARY KEY,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  grounded BOOLEAN,
  sources JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Speeds up chronological message loading per conversation.
CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
  ON messages (conversation_id, created_at);

-- Daily API usage counters shared across restarts to protect Gemini free-tier quotas.
CREATE TABLE IF NOT EXISTS daily_quota (
  usage_date TEXT PRIMARY KEY,
  chat_requests INTEGER NOT NULL DEFAULT 0,
  embed_requests INTEGER NOT NULL DEFAULT 0
);
