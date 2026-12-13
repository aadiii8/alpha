# Alpha — System Architecture

This document defines the planned architecture, data flow, database schema, and REST API contract for **Alpha**.

---

## 1. Ingestion Pipeline

```mermaid
flowchart LR
    A["1. Upload File (PDF / TXT / DOCX)"] --> B["2. Extract Text + Page Numbers"]
    B --> C["3. Split into Overlapping Chunks"]
    C --> D["4. Generate Embeddings (Gemini API)"]
    D --> E["5. Store Document & Vectors in PostgreSQL (pgvector)"]
```

### Plain-Language Explanation
1. **Upload File:** The user selects a PDF, TXT, or DOCX file in the frontend and sends it to the backend upload endpoint.
2. **Extract Text + Page Numbers:** The parser reads raw text from the file while keeping track of which page each piece of text came from (for TXT/DOCX without fixed pages, logical page/section numbers are assigned).
3. **Split into Overlapping Chunks:** Long text is broken into smaller pieces (chunks) with slight overlap between neighbors so sentences or ideas split across boundaries are not lost. Each chunk keeps its source `page_number` and `chunk_index`.
4. **Generate Embeddings:** Each chunk's text is converted into a numeric vector (embedding) that captures its semantic meaning using the embedding provider interface.
5. **Store in PostgreSQL (`pgvector`):** File metadata is saved in the `documents` table, and every chunk's text, metadata, and embedding vector are saved in the `chunks` table.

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

## 3. Planned Database Schema (Design Only — No Migration Yet)

We will use PostgreSQL with the `pgvector` extension enabled (`CREATE EXTENSION IF NOT EXISTS vector;`).

### `documents` Table
Stores one row per uploaded file.

| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `SERIAL` | Primary key |
| `filename` | `TEXT` | Original uploaded file name (`NOT NULL`) |
| `file_type` | `TEXT` | `'pdf'`, `'txt'`, or `'docx'` (`NOT NULL`) |
| `file_size` | `INTEGER` | File size in bytes |
| `page_count` | `INTEGER` | Total pages/sections extracted |
| `created_at` | `TIMESTAMPTZ` | Defaults to `NOW()` |

### `chunks` Table
Stores text segments, metadata, and their embedding vectors linked to a parent document.

| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `SERIAL` | Primary key |
| `document_id` | `INTEGER` | Foreign key -> `documents(id)` `ON DELETE CASCADE` |
| `chunk_index` | `INTEGER` | Zero-based order of the chunk within the document (`NOT NULL`) |
| `page_number` | `INTEGER` | Source page number for citations (`NOT NULL DEFAULT 1`) |
| `content` | `TEXT` | Raw text content of the chunk (`NOT NULL`) |
| `embedding` | `VECTOR(768)` | Embedding vector (`768` dims, or matching chosen Gemini embedding output dimension) |
| `created_at` | `TIMESTAMPTZ` | Defaults to `NOW()` |

> **Planned Index:** An HNSW or IVFFlat cosine similarity index (`vector_cosine_ops`) on `chunks(embedding)` for fast top-k retrieval.

---

## 4. Planned REST API Endpoints

| Method | Path | Request | Response |
| --- | --- | --- | --- |
| `GET` | `/health` | None | `200 OK` `{ "status": "ok" }` |
| `POST` | `/api/documents` | `multipart/form-data` with `file` (PDF/TXT/DOCX) | `201 Created` `{ "document": { "id", "filename", "fileType", "pageCount", "chunkCount", "createdAt" } }` |
| `GET` | `/api/documents` | None | `200 OK` `{ "documents": [ { "id", "filename", "fileType", "pageCount", "createdAt" } ] }` |
| `DELETE` | `/api/documents/:id` | Path param `id` | `200 OK` `{ "deleted": true, "id": 1 }` |
| `POST` | `/api/chat` | JSON `{ "question": "...", "documentIds": [1, 2] }` (`documentIds` optional) | `200 OK` `{ "answer": "...", "found": true, "sources": [ { "documentId", "filename", "pageNumber", "score", "snippet" } ] }` |
