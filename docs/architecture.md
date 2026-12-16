# Alpha — System Architecture

This document defines the architecture, data flow, database schema, REST API contract, and frontend structure for **Alpha**.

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

## 2. Query Pipeline (Implemented in Phases 5 & 6)

```mermaid
flowchart LR
    A["1. POST /api/chat (Validate & Check Docs)"] --> B["2. Embed Question (RETRIEVAL_QUERY)"]
    B --> C["3. Top-5 Cosine Search in pgvector (<=>)"]
    C --> D{"Any Chunk >= SIMILARITY_THRESHOLD (0.58)?"}
    D -- Yes --> E["4. Build Prompt-Injection-Safe Grounded Prompt"]
    E --> F["5. Call LLM (60s Timeout, Lowest Thinking)"]
    F --> G["6. Return { answer, grounded: true, sources }"]
    D -- No --> H["Return { answer: 'I could not find this in the document.', grounded: false, sources: [] }"]
```

### Plain-Language Explanation
1. **Validate & Check Docs:** `POST /api/chat` trims `question` (1–1000 chars), validates optional `documentIds`, and checks `hasMatchingDocuments()`. If no documents exist (or none match `documentIds`), it returns `400` (`"Upload a document first"`).
2. **Embed Question:** `embedQuery()` converts the question into a 768-dimensional vector using `RETRIEVAL_QUERY`.
3. **Top-K Cosine Similarity Search:** `searchChunks()` ranks stored chunks in Neon `pgvector` by cosine distance (`<=>`), returning `similarity = 1 - distance` alongside `filename`, `pageNumber`, and `chunkIndex`.
4. **Threshold Gate (`SIMILARITY_THRESHOLD = 0.58`):** `retrieveContext()` drops chunks below `0.58`. If zero chunks remain, Alpha skips calling the LLM—saving free-tier quota and guaranteeing deterministic refusal.
5. **Build Grounded Prompt:** `generateAnswer()` places surviving chunks inside `<context>` tags, instructs the LLM to treat `<context>` strictly as untrusted data (prompt-injection defense), cite `(filename, p. N)`, and reply `"I could not find this in the document."` if context is insufficient.
6. **Return Answer + Citations:** The API returns `{ answer, grounded, sources }` where each source includes `{ documentId, filename, pageNumber, chunkIndex, similarity, snippet }` (first ~200 chars).

---

## 2b. Streaming & Follow-Up Pipeline (Implemented in Phase 8)

```mermaid
flowchart LR
    A["1. POST /api/chat/stream (Save User Msg)"] --> B{"Has Prior History?"}
    B -- Yes --> C["2. condenseQuestion (Last 4 Msgs -> Standalone)"]
    B -- No --> D["Keep Original Question"]
    C --> E["3. Retrieve Top-5 in pgvector (Threshold 0.58)"]
    D --> E
    E --> F["4. Emit SSE 'sources' (+ standaloneQuestion)"]
    F --> G{"Chunks >= 0.58?"}
    G -- Yes --> H["5. Stream LLM Tokens ('token' events, 15s ': ping')"]
    H --> I["6. Save Assistant Msg & Emit 'done'"]
    G -- No --> J["Emit Refusal Token, Save Msg & Emit 'done'"]
```

- **Why condense follow-ups?** Embedding `"Can you explain the third one?"` on its own loses the topic (`LangGraph`). `condenseQuestion()` uses the last ~4 messages with a 15s timeout to rewrite it into a standalone search query (falling back to the original question on timeout/error), while `streamAnswer()` uses `<conversation_history>` **only** to resolve references—never as a source of factual claims.
- **Shared chat history note:** There is no login/authentication in this version, so `conversations` and `messages` in PostgreSQL are shared across anyone using the deployment (per-user isolation via `user_id` is a clean future extension).

---

## 3. Database Schema (Implemented in Phases 3, 4 & 8)

Defined in [schema.sql](file:///D:/vibecoding/alpha/server/src/db/schema.sql) and applied via `npm run db:migrate`. Uses PostgreSQL with `pgvector` and `pgcrypto` enabled.

### `documents` Table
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
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `BIGSERIAL` | Primary key |
| `document_id` | `BIGINT` | Foreign key -> `documents(id)` `ON DELETE CASCADE` (`NOT NULL`) |
| `chunk_index` | `INTEGER` | Zero-based order of the chunk within the document (`NOT NULL`) |
| `page_number` | `INTEGER` | Source page number for citations (`NOT NULL DEFAULT 1`) |
| `content` | `TEXT` | Raw text content of the chunk (`NOT NULL`) |
| `embedding` | `VECTOR(768)` | 768-dimensional embedding vector (`NOT NULL`) |
| `created_at` | `TIMESTAMPTZ` | Defaults to `NOW()` (`NOT NULL`) |

### `conversations` Table (Added in Phase 8)
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `UUID` | Primary key (`DEFAULT gen_random_uuid()`) |
| `title` | `TEXT` | Auto-set from first ~50 chars of first question (`NOT NULL DEFAULT 'New chat'`) |
| `created_at` | `TIMESTAMPTZ` | Defaults to `NOW()` (`NOT NULL`) |
| `updated_at` | `TIMESTAMPTZ` | Bumped whenever a message is added or chat is renamed (`NOT NULL`) |

### `messages` Table (Added in Phase 8)
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `BIGSERIAL` | Primary key |
| `conversation_id` | `UUID` | Foreign key -> `conversations(id)` `ON DELETE CASCADE` (`NOT NULL`) |
| `role` | `TEXT` | `CHECK (role IN ('user', 'assistant'))` (`NOT NULL`) |
| `content` | `TEXT` | Message text (`NOT NULL`) |
| `grounded` | `BOOLEAN` | `true` for grounded answers, `false` for refusals, `NULL` for user messages |
| `sources` | `JSONB` | Array of source citations stored with assistant replies |
| `created_at` | `TIMESTAMPTZ` | Defaults to `NOW()` (`NOT NULL`) |

### Indexes & Why HNSW + Cosine Distance (`<=>`)
- **`idx_chunks_document_id` (B-tree on `chunks(document_id)`):** Speeds up filtering queries to specific documents and accelerates `ON DELETE CASCADE` when a document is deleted.
- **`idx_messages_conversation_created` (B-tree on `messages(conversation_id, created_at)`):** Loads conversation messages rapidly in chronological order.
- **`idx_chunks_embedding_hnsw` (HNSW with `vector_cosine_ops`):**
  - **Why Cosine Distance (`<=>`):** Text embeddings capture semantic direction rather than raw magnitude. Cosine similarity (`1 - cosine_distance`) compares the angle between vectors, so short and long chunks remain directly comparable.
  - **Why HNSW:** Hierarchical Navigable Small World (HNSW) builds a multi-layer proximity graph that finds approximate nearest neighbors in sub-linear time without needing a separate training step (unlike IVFFlat), and can be created on an empty table during initial migration.

---

## 4. REST API Endpoints (Phases 3–8 Active)

| Method | Path | Request | Response |
| --- | --- | --- | --- |
| `GET` | `/health` | None | `200 OK` `{ "status": "ok" }` |
| `GET` | `/health/db` | None | `200 OK` `{ "status": "ok", "db": "connected", "pgvector": true }` |
| `POST` | `/api/documents` | `multipart/form-data` with `file` (PDF/TXT/DOCX, max 10 MB, max 150 PDF pages) | `201 Created` `{ "document": { ... } }` (`409` duplicate, `400`/`413`/`415`/`422` validation) |
| `GET` | `/api/documents` | None | `200 OK` `{ "documents": [ ... ] }` |
| `DELETE` | `/api/documents/:id` | Path param `id` | `200 OK` `{ "deleted": true, "id": 1 }` (`404` if missing; cascades chunks) |
| `POST` | `/api/chat` | JSON `{ "question": "...", "documentIds": [1, 2] }` | `200 OK` `{ "answer": "...", "grounded": true/false, "sources": [ ... ] }` |
| `POST` | `/api/chat/stream` | JSON `{ "question": "...", "documentIds": [1, 2], "conversationId": "uuid" }` | `text/event-stream` emitting `sources`, `token`..., `done` (or `error`) + `: ping` every 15s |
| `GET` | `/api/conversations` | None | `200 OK` `{ "conversations": [ ... ] }` |
| `POST` | `/api/conversations` | JSON `{ "title": "..." }` (optional) | `201 Created` `{ "conversation": { ... } }` |
| `GET` | `/api/conversations/:id` | Path param UUID `id` | `200 OK` `{ "conversation": {...}, "messages": [...] }` (`404` if missing) |
| `PATCH` | `/api/conversations/:id` | JSON `{ "title": "..." }` | `200 OK` `{ "conversation": {...} }` |
| `DELETE` | `/api/conversations/:id` | Path param UUID `id` | `200 OK` `{ "deleted": true, "id": "uuid" }` (cascades messages) |

---

## 5. Frontend Structure (Implemented in Phases 7 & 8)

The React UI lives in `client/` and proxies `/api/*` requests directly to `http://localhost:5000` via [vite.config.js](file:///D:/vibecoding/alpha/client/vite.config.js).

- **API Layer ([api.js](file:///D:/vibecoding/alpha/client/src/api.js)):** `fetch` wrappers + `streamQuestion()` SSE parser (`ReadableStream`) normalizing HTTP/network errors into `ApiError`.
- **State Hooks (`client/src/hooks/`):**
  - `useDocuments.js`: Loads documents, maintains active `selectedIds` chat scope checkboxes, and handles upload/delete with inline error banners.
  - `useChat.js`: Streams tokens, persists active conversation ID in `localStorage`, loads/renames/deletes Neon conversations, and tracks `"Searched for: ..."` follow-up rewrites.
- **UI Components (`client/src/components/`):**
  - `Sidebar.jsx`: Desktop fixed sidebar and mobile slide-over drawer (`Escape` + backdrop close).
  - `UploadPanel.jsx`: Drag-and-drop zone, file picker (`.pdf`, `.txt`, `.docx`), upload progress indicator, and dismissible alerts.
  - `ChatList.jsx`: `"Chats"` section with `New chat`, relative timestamps, inline rename, and two-step inline delete confirmation.
  - `DocumentList.jsx`: Displays file badges, page/chunk counts, relative timestamps, chat-scope checkboxes, and two-step inline delete confirmation.
  - `ChatWindow.jsx`: Header with scope summary & `Clear chat`, empty welcome card with clickable example questions, auto-scrolling message list (`aria-live="polite"`), bottom composer (`Enter` sends, `Shift+Enter` newline, `1000`-char limit), and `Stop generating` button.
  - `MessageBubble.jsx` & `SourceChips.jsx`: Progressive `react-markdown` rendering, `"Searched for: ..."` follow-up badge, distinct muted refusal cards (`Not found in your documents`), error bubbles with `Retry`, and clickable source chips expanding snippet + similarity percentage.
  - `AccessKeyScreen.jsx`: Rendered automatically whenever `/api/*` returns `401`, storing the validated key in browser `sessionStorage` (never bundled in code).

---

## 6. Production Deployment & Hardening (Phase 10)

```mermaid
flowchart LR
    U["User Browser (React SPA + x-access-key)"] --> R["Render Web Service (Express + Node)"]
    subgraph Security["Express Middleware & Quotas"]
      H["Helmet CSP + trust proxy"] --> A["ACCESS_KEY Guard (/api/*)"]
      A --> RL["IP Rate Limiters (API / Chat / Upload)"]
      RL --> Q["DAILY_CHAT_LIMIT, DAILY_EMBED_BUDGET, MAX_TOTAL_CHUNKS"]
    end
    R --> Static["NODE_ENV=production -> client/dist static + SPA fallback"]
    R --> Security
    Security --> N[("Neon PostgreSQL + pgvector")]
    Security --> G["Gemini API (gemini-embedding-001 + gemini-3.5-flash-lite)"]
```

- **Same-origin single web service:** In `NODE_ENV=production`, Express serves `client/dist` directly and falls back to `index.html` for non-`/api` routes, eliminating cross-origin CORS configuration.
- **Open health checks vs guarded APIs:** `GET /health` and `GET /health/db` sit before `requireAccessKey`, letting Render health checks and UptimeRobot monitor availability while `/api/*` enforces constant-time `x-access-key` verification when `ACCESS_KEY` is set.
- **Dual Database Mode (Local Docker `pgvector` vs Cloud Neon):** `pool.js` inspects `DATABASE_URL` and automatically disables SSL for loopback hosts (`localhost`, `127.0.0.1`, `::1`) while keeping SSL enabled for remote Neon URLs (with an optional `DATABASE_SSL` override). This lets the same codebase run offline-DB demos via `docker-compose.yml` + `start-demo.bat` or deploy on Render with Neon (Gemini API still requires internet in both modes).
