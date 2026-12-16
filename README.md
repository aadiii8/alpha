# Alpha — RAG Knowledge Assistant

Alpha is a Retrieval-Augmented Generation (RAG) knowledge assistant built as a 3rd-year B.Tech AI & ML minor project. Users upload documents (**PDF**, **TXT**, **DOCX**) and ask questions in a chat interface. Alpha answers **strictly from the uploaded documents** with source citations (file name + page number), or explicitly states when the answer is not found instead of guessing.

## Features
- **Document Ingestion:** Drag-and-drop or browse to upload **PDF**, **TXT**, or **DOCX** files (`10 MB` max, `150` PDF pages max) with SHA-256 duplicate detection.
- **Scoped Document List:** View page/chunk counts and timestamps, check/uncheck files to scope chat search, and delete files with inline confirmation.
- **Grounded RAG Chat (Streaming SSE):** Tokens stream live with a **Stop generating** button and clickable **Sources** chips showing file name, page number, similarity score, and snippet.
- **Persistent Chat History & Follow-Ups:** Conversations and messages persist in Neon PostgreSQL (rename, delete, reload restoration), with automatic follow-up question rewriting (`"Searched for: ..."`).
  > *Note:* Because there is no login/authentication yet, chat history is shared across anyone using the same deployment (per-user isolation is a future improvement).
- **Strict Grounding & Refusal:** Out-of-scope questions return `"I could not find this in the document."` in a distinct muted card instead of hallucinating.
- **Responsive Dark UI:** Fixed desktop sidebar and slide-over mobile drawer.
- **Production Hardening (Phase 10):** Single-service production bundle serving (`client/dist`), optional `ACCESS_KEY` (`x-access-key` header + `sessionStorage` prompt), Helmet CSP headers, IP rate limits, daily chat/embedding caps, and DB chunk caps.

---

## Live Deployment

- **Live URL:** `<add-your-render-url-here>` *(e.g. `https://alpha-rag-assistant.onrender.com` — see [DEPLOYMENT.md](DEPLOYMENT.md) for step-by-step Neon + Render setup)*
- **Security Notes:**
  - Setting `ACCESS_KEY` in Render locks all `/api/*` endpoints behind an `x-access-key` header (constant-time SHA-256 comparison) while keeping `/health` open for uptime checks. Leave `ACCESS_KEY` empty locally to disable the gate in development.
  - Built-in safeguards (`RATE_LIMIT_*`, `DAILY_CHAT_LIMIT=200`, `DAILY_EMBED_BUDGET=600`, `MAX_TOTAL_CHUNKS=3000`) protect your free-tier Gemini quota and Neon storage from abuse. Never commit secrets or `.env` files to git.

---

## Tech Stack

- **Frontend:** React (Vite) + Tailwind CSS
- **Backend:** Node.js + Express (plain JavaScript, ES modules)
- **Database:** PostgreSQL with `pgvector` (Neon free tier), plain SQL via `pg` (no ORM)
- **Embeddings & LLM:** Google Gemini API (`gemini-embedding-001` at `768` dimensions + `gemini-3.5-flash-lite`), wrapped behind a swappable provider interface
- **Custom RAG:** Chunking, cosine retrieval, and grounded prompting written from scratch (no LangChain)

---

## Architecture Overview

```mermaid
flowchart LR
    subgraph Ingestion["Ingestion Pipeline"]
        U["Upload PDF / TXT / DOCX"] --> P["Extract Text + Page Numbers"]
        P --> C["Chunk Text (~800 chars, 120 overlap)"]
        C --> E1["Embed Chunks (768-d)"]
        E1 --> DB[("PostgreSQL + pgvector")]
    end

    subgraph Query["Query Pipeline"]
        Q["User Question"] --> E2["Embed Question (768-d)"]
        E2 --> S["Top-K Cosine Search (<=>)"]
        DB --> S
        S --> L["Grounded Prompt + Gemini LLM"]
        L --> A["Answer + Citations / 'Not Found'"]
    end
```

---

## Setup Instructions

> **Important:** Everyone running this project must create and use their **own** free Gemini API key and **own** Neon database. Never commit `server/.env` or share credentials.

### 1. Clone the Repository
```bash
git clone https://github.com/aadiii8/alpha.git
cd alpha
```

### 2. Install Dependencies
```bash
cd server
npm install

cd ../client
npm install
```

### 3. Choose Your Database (Local Docker PostgreSQL OR Neon Cloud) & Gemini Key
1. **Gemini API Key:** Sign in to [Google AI Studio](https://aistudio.google.com) and create a free API key.
   > **Note:** Even when running PostgreSQL locally, the AI layer (`gemini-embedding-001` & `gemini-3.5-flash-lite`) still requires an active internet connection to reach the Gemini API.
2. **Database — Option A (Local PostgreSQL + `pgvector` via Docker, Recommended for Demos):**
   - Install Docker Desktop (`winget install Docker.DockerDesktop` on Windows) and start it.
   - Add a unique `LOCAL_DB_PASSWORD` in `server/.env` and set `DATABASE_URL=postgresql://postgres:<LOCAL_DB_PASSWORD>@localhost:5432/alpha`.
   - Start PostgreSQL with `docker compose --env-file server/.env up -d` (uses `pgvector/pgvector:pg16` with persistent named volume `alpha_pgdata`; SSL is automatically disabled for `localhost`).
3. **Database — Option B (Cloud Neon PostgreSQL, Used on Render):**
   - Create a free project on [Neon](https://neon.tech) and set `DATABASE_URL` to your direct Neon connection string (`?sslmode=require`). SSL stays automatically enabled for remote hosts (override anytime via `DATABASE_SSL=true/false`).
   - To copy indexed `documents` and `chunks` from Neon into your local database with **0 embedding API calls**, set `NEON_DATABASE_URL` in `server/.env` and run `npm --prefix server run db:copy-from-neon`.

### 4. Configure `server/.env`
Copy `server/.env.example` to `server/.env` and fill in your values:

```bash
# On Windows PowerShell (from alpha/server)
Copy-Item .env.example .env
```

```env
PORT=5000
DATABASE_URL=postgresql://USER:PASSWORD@HOST/DBNAME?sslmode=require
GEMINI_API_KEY=your_gemini_api_key_here
EMBEDDING_MODEL=gemini-embedding-001
LLM_MODEL=gemini-3.5-flash-lite
SIMILARITY_THRESHOLD=0.58
```

### 5. Run the Database Migration
From `alpha/server`:
```bash
npm run db:migrate
```
Optional checks:
```bash
npm run db:smoke           # Verify pgvector + cosine search + cascade delete
npm run db:copy-from-neon  # Copy documents & chunks from NEON_DATABASE_URL to local DB (0 embed calls)
```

---

## Running Alpha Locally

### Option 1: One-Click Windows Demo Launcher (Production Mode)
Double-click **`start-demo.bat`** in the repo root (or run it from terminal). It works with **Neon cloud Postgres** (keep a phone hotspot ready as internet backup for Neon + Gemini during demos) OR local Docker Postgres:
1. If `DATABASE_URL` is `localhost`, starts local PostgreSQL (`docker compose --env-file server\.env up -d` or running Postgres service); if remote (Neon), skips Docker automatically.
2. Runs `npm --prefix server run db:migrate`.
3. Builds `client/dist` if missing, starts Express in `NODE_ENV=production` with `ACCESS_KEY` blank locally, and opens `http://localhost:5000`.

Run **`stop-demo.bat`** afterwards to shut down the server (and pause Docker if using a local database).

### Option 2: Manual Development Servers (Two Terminals)

### Start the Backend Server
```bash
cd server
npm run dev
```
- Server runs on `http://localhost:5000`
- `GET /health` -> `{"status":"ok"}`
- `GET /health/db` -> `{"status":"ok","db":"connected","pgvector":true}`
- `POST /api/documents` -> Upload PDF, TXT, or DOCX (`multipart/form-data`, field `file`, max `10 MB`, max `150` PDF pages)
- `GET /api/documents` -> List uploaded documents (newest first)
- `DELETE /api/documents/:id` -> Delete a document and cascade-delete its chunks
- `POST /api/chat` -> Ask a question (`{ "question", "documentIds"? }`) and receive `{ answer, grounded, sources }`
- `POST /api/chat/stream` -> Stream answers via Server-Sent Events (`sources`, `token`, `done`) and save to conversation history
- `GET/POST/PATCH/DELETE /api/conversations` -> List, create, load (`:id`), rename, and delete persistent chats

Optional test and evaluation suites (run while the server is running, except `eval:retrieval` which runs standalone from cache):
```bash
cd server
npm run test:ingest
npm run test:chat
npm run test:stream
npm run test:edge       # ~9 live embedding calls (Phase 9 edge-case tests)
npm run eval:retrieval  # 0 live calls once cached (Experiments A & B)
npm run eval:answers    # Resumable Experiment C (~40 query embeddings if docs cached)
npm run test:security   # Production serving, access key, Helmet, rate limits & caps (~1 embed call)
```

### Start the Frontend Client
```bash
cd client
npm run dev
```
- Open the local Vite URL printed in the terminal (typically `http://localhost:5173`).
- Vite automatically proxies `/api/*` requests to `http://localhost:5000` (run the backend server in a separate terminal).

---

## Screenshots

| Empty State | Documents Loaded |
| --- | --- |
| ![Empty State](docs/screenshots/01-empty-state.png) | ![Documents Loaded](docs/screenshots/02-documents-loaded.png) |

| Grounded Answer + Sources Expanded | Out-of-Scope Refusal |
| --- | --- |
| ![Grounded Answer with Sources](docs/screenshots/03-grounded-answer-sources.png) | ![Refusal Card](docs/screenshots/04-refusal.png) |

| Mobile Drawer & Responsive View | Streaming Grounded Answer |
| --- | --- |
| ![Mobile View](docs/screenshots/05-mobile-view.png) | ![Streaming Answer](docs/screenshots/06-streaming.png) |

| Persistent Chat History | Follow-Up Context Rewrite |
| --- | --- |
| ![Chat History](docs/screenshots/07-chat-history.png) | ![Follow-Up Rewrite](docs/screenshots/08-follow-up.png) |

### Run the Phase 2 CLI Proof of Concept
From the repo root (`alpha/`):
```bash
node poc/run.js path/to/file.pdf "Your question here"
```

---

## Project Roadmap & Progress

- [x] **Phase 1:** Planning, architecture, repo setup
- [x] **Phase 2:** Proof of concept script (1 PDF -> chunk -> embed -> ask -> answer)
- [x] **Phase 3:** Backend + DB setup (Express, Neon, `pgvector` schema)
- [x] **Phase 4:** Ingestion pipeline (upload API, parsing, chunking, embeddings, storage)
- [x] **Phase 5:** Retrieval (cosine similarity, top-k)
- [x] **Phase 6:** Answer generation (prompt, LLM call, citations, "not found" handling)
- [x] **Phase 7:** Frontend (chat UI, upload panel, document list)
- [x] **Phase 8:** Advanced features (streaming, source chips, multi-doc, chat history)
- [x] **Phase 9:** Testing and evaluation (test question set, chunk size comparison)
- [ ] **Phase 10:** Deployment and documentation

---

## Further Documentation

- [Project Context & Rules](PROJECT_CONTEXT.md)
- [System Architecture, Schema & API](docs/architecture.md)
- [Tools & Libraries](docs/tools.md)
- [Phase 2 POC Test Results](docs/phase2-test-results.md)
- [Phases 5 & 6 Evaluation Results](docs/phase5-6-test-results.md)
- [Phase 8 Streaming & History Results](docs/phase8-test-results.md)
- [Phase 9 Evaluation Report](docs/phase9-evaluation.md)
- [Deployment Guide (Render + Neon)](DEPLOYMENT.md)
- [2-Minute Backup Demo Recording Guide](docs/DEMO_RECORDING.md)
