# Alpha — System Architecture

This document defines the planned architecture, data flow, database schema, and REST API contract for **Alpha**.

---

## 1. Ingestion Pipeline (Implemented in Phase 4)

```mermaid
flowchart LR
    A["1. Upload File (PDF / TXT / DOCX, <= 10 MB)"] --> B["2. SHA-256 Duplicate Check"]
    B --> C["3. Parse Text + Page / Virtual Page Numbers"]
    C --> D["4. Split into Overlapping Chunks"]
    D --> E["5. Generate 768-d Embeddings (Gemini API)"]
    E --> F["6. Save Document + Chunks in One DB Transaction"]
```

### Plain-Language Explanation
1. **Upload File:** `POST /api/documents` receives a `PDF`, `TXT`, or `DOCX` file in memory via `multer` (max `10 MB`; PDFs capped at `150` pages).
2. **Duplicate Check:** `ingestDocument()` hashes the file buffer with SHA-256 and checks `documents.content_hash`, returning `409 Conflict` with the existing document ID if already uploaded.
3. **Extract Text + Page Numbers:** `parseDocument()` reads per-page text for PDFs via `pdfjs-dist`, or splits raw text (`.txt` / `mammoth` `.docx`) into ~`3000`-character virtual pages on paragraph boundaries so citations always have a page number.
4. **Split into Overlapping Chunks:** `chunkPages()` splits each page independently (~`800` chars, `120` overlap) without crossing page boundaries.
5. **Generate Embeddings:** `embedDocuments()` calls `gemini-embedding-001` (`768` dims, `RETRIEVAL_DOCUMENT`) in batches of `25` with rate-limit retry and logs progress (`embedded X/Y chunks`).
6. **Store Atomically in PostgreSQL (`pgvector`):** `saveDocumentWithChunks()` inserts the `documents` row and all `chunks` rows in a single `BEGIN`/`COMMIT` transaction—so if parsing or embedding fails, nothing is left half-saved in the database.

---

## 2. Query Pipeline

```mermaid
flowchart LR
    A["1. User Question"] --> B["2. Embed Question (Gemini API)"]
    B --> C["3. Top-K Cosine Similarity Search (pgvector)"]
    C --> D{"Relevant Chunks Found?"}
    D -- Yes --> E["4. Build Grounded Prompt with Context"]
    E --> F["5. Call LLM (Gemini API)"]
    F --> G["6. Return Answer + Citations (File + Page)"]
    D -- No --> H["Return 'Not found in uploaded documents'"]
```

### Plain-Language Explanation
1. **User Question:** The user types a question into the Alpha chat UI.
2. **Embed Question:** The same embedding model converts the question into a vector so it lives in the same mathematical space as the stored document chunks.
3. **Top-K Cosine Similarity Search:** PostgreSQL (`pgvector`) compares the question vector against stored chunk vectors using cosine distance and returns the `k` closest (most semantically similar) chunks.
4. **Relevance Check:** If no chunks meet the minimum similarity threshold (or the corpus is empty), Alpha skips guessing and immediately tells the user the answer is not in the uploaded documents.
5. **Build Grounded Prompt:** The retrieved chunks—along with their file names and page numbers—are placed into a strict prompt instructing the LLM to answer **only** from that context and say "not found" if the context lacks the answer.
6. **Return Answer + Citations:** The LLM generates the final response, and the API returns both the answer text and structured source citations (`fileName`, `pageNumber`, `snippet`).

---

## 3. Database Schema (Implemented in Phase 3)

Defined in [schema.sql](file:///D:/vibecoding/alpha/server/src/db/schema.sql) and applied via `npm run db:migrate`. Uses PostgreSQL with the `pgvector` extension enabled (`CREATE EXTENSION IF NOT EXISTS vector;`).

### `documents` Table
Stores one row per uploaded file.

| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `BIGSERIAL` | Primary key |
| `filename` | `TEXT` | Original uploaded file name (`NOT NULL`) |
| `mime_type` | `TEXT` | MIME type such as `application/pdf`, `text/plain` (`NOT NULL`) |
| `content_hash` | `TEXT` | SHA-256 hash of file content with unique partial index `idx_documents_content_hash` |
| `page_count` | `INTEGER` | Total pages/sections extracted (`NOT NULL DEFAULT 0`) |
| `chunk_count` | `INTEGER` | Total chunks stored for this document (`NOT NULL DEFAULT 0`) |
| `created_at` | `TIMESTAMPTZ` | Defaults to `NOW()` (`NOT NULL`) |

### `chunks` Table
Stores text segments, metadata, and their embedding vectors linked to a parent document.

| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `BIGSERIAL` | Primary key |
| `document_id` | `BIGINT` | Foreign key -> `documents(id)` `ON DELETE CASCADE` (`NOT NULL`) |
| `chunk_index` | `INTEGER` | Zero-based order of the chunk within the document (`NOT NULL`) |
| `page_number` | `INTEGER` | Source page number for citations (`NOT NULL DEFAULT 1`) |
| `content` | `TEXT` | Raw text content of the chunk (`NOT NULL`) |
| `embedding` | `VECTOR(768)` | 768-dimensional embedding vector (`NOT NULL`) |
| `created_at` | `TIMESTAMPTZ` | Defaults to `NOW()` (`NOT NULL`) |

### Indexes & Why HNSW + Cosine Distance (`<=>`)
- **`idx_chunks_document_id` (B-tree on `chunks(document_id)`):** Speeds up filtering queries to specific documents and accelerates `ON DELETE CASCADE` when a document is deleted.
- **`idx_chunks_embedding_hnsw` (HNSW with `vector_cosine_ops`):**
  - **Why Cosine Distance (`<=>`):** Text embeddings capture semantic direction rather than raw magnitude. Cosine similarity (`1 - cosine_distance`) compares the angle between vectors, so short and long chunks remain directly comparable.
  - **Why HNSW:** Hierarchical Navigable Small World (HNSW) builds a multi-layer proximity graph that finds approximate nearest neighbors in sub-linear time without needing a separate training step (unlike IVFFlat), and can be created on an empty table during initial migration.

---

## 4. REST API Endpoints (Phase 4 Active + Planned)

| Method | Path | Request | Response |
| --- | --- | --- | --- |
| `GET` | `/health` | None | `200 OK` `{ "status": "ok" }` *(active)* |
| `GET` | `/health/db` | None | `200 OK` `{ "status": "ok", "db": "connected", "pgvector": true }` *(active)* |
| `POST` | `/api/documents` | `multipart/form-data` with `file` (PDF/TXT/DOCX, max 10 MB, max 150 PDF pages) | `201 Created` `{ "document": { "id", "filename", "mime_type", "content_hash", "page_count", "chunk_count", "created_at" } }` *(active; `409` duplicate, `400`/`413`/`415`/`422` validation)* |
| `GET` | `/api/documents` | None | `200 OK` `{ "documents": [ { "id", "filename", "mime_type", "page_count", "chunk_count", "created_at" } ] }` *(active)* |
| `DELETE` | `/api/documents/:id` | Path param `id` | `200 OK` `{ "deleted": true, "id": 1 }` (`404` if missing; cascades chunks) *(active)* |
| `POST` | `/api/chat` | JSON `{ "question": "...", "documentIds": [1, 2] }` (`documentIds` optional) | `200 OK` `{ "answer": "...", "found": true, "sources": [ { "documentId", "filename", "pageNumber", "similarity", "snippet" } ] }` *(planned)* |
