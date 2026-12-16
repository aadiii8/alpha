# Alpha — Project Context

> **Important:** Every future phase MUST start by reading this file (`PROJECT_CONTEXT.md`) to stay aligned on scope, architecture, coding conventions, and current progress.

**Project Path:** `D:\vibecoding\alpha`

---

## 1. Project Goal

**Alpha** is a college minor project (3rd-year B.Tech AI & ML): a **Retrieval-Augmented Generation (RAG) Knowledge Assistant**.

- Users upload documents (**PDF**, **TXT**, **DOCX**) and ask questions in a chat interface.
- Alpha answers **only** from the uploaded documents and provides **source citations** (`file name` + `page number`).
- If the answer is not present in the uploaded documents, Alpha explicitly states that it cannot find the answer in the provided files instead of guessing or hallucinating.
- Every part of the codebase must remain clean, simple, and easy to explain during a college viva.

---

## 2. Tech Stack (Fixed)

- **Frontend:** React (Vite) + Tailwind CSS
- **Backend:** Node.js + Express (plain JavaScript, ES modules)
- **Database:** PostgreSQL with `pgvector` (Neon free tier)
- **Embeddings & LLM:** Gemini API (free tier), wrapped behind a small provider interface so it can be swapped for Ollama or another provider later
- **No LangChain:** Chunking, retrieval, and prompt construction are written from scratch for clarity and full control.

---

## 3. The 10 Phases

1. **Phase 1:** Planning, architecture, repo setup *(current phase)*
2. **Phase 2:** Proof of concept script (1 PDF -> chunk -> embed -> ask -> answer)
3. **Phase 3:** Backend + DB setup (Express, Neon, `pgvector` schema)
4. **Phase 4:** Ingestion pipeline (upload API, parsing, chunking, embeddings, storage)
5. **Phase 5:** Retrieval (cosine similarity, top-k)
6. **Phase 6:** Answer generation (prompt, LLM call, citations, "not found" handling)
7. **Phase 7:** Frontend (chat UI, upload panel, document list)
8. **Phase 8:** Advanced features (streaming, source chips, multi-doc, chat history)
9. **Phase 9:** Testing and evaluation (test question set, chunk size comparison)
10. **Phase 10:** Deployment and documentation

---

## 4. Folder Structure

```text
D:\vibecoding\alpha\
├── client/                  # Vite + React + Tailwind CSS frontend
│   ├── src/
│   │   ├── components/      # Sidebar, UploadPanel, ChatList, DocumentList, ChatWindow, MessageBubble, SourceChips, AccessKeyScreen
│   │   ├── hooks/           # useDocuments.js, useChat.js
│   │   ├── api.js           # Fetch wrappers & SSE stream client with x-access-key support
│   │   ├── App.jsx
│   │   ├── index.css
│   │   └── main.jsx
│   ├── index.html
│   ├── package.json
│   └── vite.config.js       # Proxies /api to http://localhost:5000
├── server/                  # Node.js + Express backend (ES modules)
│   ├── scripts/             # Verification & eval scripts (db-smoke, db:copy-from-neon, ingest, chat, stream, eval-retrieval, eval-answers, edge-tests, security-test)
│   ├── src/
│   │   ├── config/          # Environment validation & AI provider configuration
│   │   ├── db/              # pg Pool, schema.sql, migrate.js, and plain-SQL queries.js
│   │   ├── middleware/      # security.js (Helmet CSP, ACCESS_KEY guard, express-rate-limit)
│   │   ├── routes/          # Express route handlers (documents.js, chat.js, conversations.js)
│   │   ├── services/        # Core RAG modules (parser, chunker, embedder, ingest, retriever, condense, llm, quota)
│   │   ├── app.js           # Express app setup, security headers, API routes, production static SPA fallback
│   │   └── index.js         # Server listener and graceful pool shutdown
│   ├── .env.example
│   └── package.json
├── docs/
│   ├── charts/              # Phase 9 evaluation charts (PNG)
│   ├── eval-results/        # Raw JSON outputs from Phase 9 experiments
│   ├── screenshots/         # Phase 7, 8 & 10 UI verification screenshots
│   ├── architecture.md      # Diagrams, DB schema, and REST API endpoints
│   ├── eval-questions.json  # Legacy Phase 5-6 evaluation question set
│   ├── eval-set.json        # Phase 9 36-question multi-document evaluation set
│   ├── phase2-test-results.md
│   ├── phase5-6-test-results.md
│   ├── phase8-test-results.md
│   ├── phase9-evaluation.md # Phase 9 complete evaluation report (Experiments A-C & edge tests)
│   ├── DEMO_RECORDING.md    # Backup 2-minute screen-recording instructions
│   └── tools.md             # Tools & libraries with one-line justifications
├── .gitignore
├── DEPLOYMENT.md            # Step-by-step Neon + Render deployment and Demo Day guide
├── PROJECT_CONTEXT.md
├── README.md
├── docker-compose.yml       # Local PostgreSQL 16 + pgvector container config
├── package.json             # Root build/start orchestration scripts and Node engines
├── render.yaml              # Render Blueprint deployment spec
├── start-demo.bat           # Windows one-click local DB + production server + browser launch
└── stop-demo.bat            # Windows demo server & Postgres container shutdown script
```

---

## 5. Coding Rules

1. **Simple, readable JavaScript:** Use plain ES modules (`import`/`export`) without TypeScript or unnecessary abstractions.
2. **Small, single-purpose functions:** Keep functions short with shallow nesting and early returns so each step is easy to trace in a viva.
3. **Comment the "why", not the "what":** Write brief comments explaining non-obvious design decisions (e.g., why a chunk overlap or similarity threshold is chosen).
4. **No over-engineering:** Do not add frameworks, auth, background queues, or extra libraries unless a phase explicitly requires them and they are approved.
5. **Swappable AI providers:** Keep Gemini-specific API calls behind a small interface in `embedder.js` and `llm.js` so another provider (like Ollama) can replace it without touching routes or retrieval logic.
6. **Strict grounding:** Prompts and retrieval checks must ensure answers come strictly from retrieved chunks, returning a clear "not found" response when context is missing.
7. **Plain SQL over ORM:** Database access uses `pg` with plain parameterized SQL in `server/src/db/queries.js` and an idempotent `schema.sql` migration, with a single cold-start retry in `pool.js` for Neon free tier.

---

## 6. Progress

- [x] Phase 1: Planning, architecture, repo setup
- [x] Phase 2: Proof of concept script (1 PDF -> chunk -> embed -> ask -> answer)
- [x] Phase 3: Backend + DB setup (Express, Neon, pgvector schema)
- [x] Phase 4: Ingestion pipeline (upload API, parsing, chunking, embeddings, storage)
- [x] Phase 5: Retrieval (cosine similarity, top-k)
- [x] Phase 6: Answer generation (prompt, LLM call, citations, "not found" handling)
- [x] Phase 7: Frontend (chat UI, upload panel, document list)
- [x] Phase 8: Advanced features (streaming, source chips, multi-doc, chat history)
- [x] Phase 9: Testing and evaluation (test question set, chunk size comparison)
- [ ] Phase 10: Deployment and documentation
