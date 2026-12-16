# Tools & Libraries Used in Alpha

This reference lists the core tools, platforms, and libraries used across the project with a one-line explanation for each.

## Runtime & Language
- **Node.js:** Runs our backend JavaScript server and proof-of-concept scripts outside the browser.
- **JavaScript (ES Modules):** Keeps both frontend and backend in one simple, consistent language without compilation overhead.

## Frontend
- **React:** Builds the interactive chat interface, file upload panel, and document list from reusable UI components.
- **Vite:** Provides a fast development server (with `/api` proxy to Express) and production bundler for the React frontend.
- **Tailwind CSS:** Styles the user interface cleanly using utility classes without writing large custom CSS files.
- **react-markdown (Added in Phase 7):** Renders Markdown formatting (bullet lists, bold, inline code) safely inside assistant answers without using `dangerouslySetInnerHTML`.
- **lucide-react (Added in Phase 7):** Provides crisp, lightweight SVG icons for upload, delete, sources, retry, and navigation controls.
- **Fetch + `ReadableStream` SSE (Added in Phase 8):** Consumes `POST /api/chat/stream` Server-Sent Events natively in the browser without extra client dependencies.

## Backend
- **Express:** Handles HTTP routing, request parsing, and JSON responses for the REST API.
- **Multer (Added in Phase 4):** Receives uploaded PDF, TXT, and DOCX files in memory (`memoryStorage`) via `multipart/form-data` requests without writing temp files to disk.
- **Helmet (Added in Phase 10):** Sets HTTP security headers and a React-compatible Content Security Policy (CSP) without leaking stack traces or server details.
- **express-rate-limit (Added in Phase 10):** Applies sliding-window per-IP rate limits (`/api`, `/api/chat*`, `/api/documents`) behind Render's `trust proxy`.
- **Render Web Service & Blueprint (`render.yaml`, Added in Phase 10):** Serves both the Express API and built React `client/dist` bundle from one origin on Render's free plan (no CORS package needed).

## Document Parsing (Added in Phases 2 & 4)
- **pdfjs-dist:** Extracts text reliably page by page from PDF files using Mozilla's PDF.js engine (`pdfjs-dist/legacy/build/pdf.mjs`) so citations map accurately to page numbers.
- **mammoth (Added in Phase 4):** Extracts clean raw text from uploaded `.docx` Word documents.

## Database & Vector Search (Added in Phase 3)
- **PostgreSQL:** Stores document metadata, text chunks, and vector embeddings reliably in a relational database.
- **pgvector:** Adds `VECTOR(768)` storage and HNSW cosine similarity search (`<=>`) directly inside PostgreSQL.
- **Neon & Docker `pgvector/pgvector:pg16` (`docker-compose.yml`):** Hosts PostgreSQL with `pgvector` either in the cloud (Neon free tier for Render) or locally in a Docker container (`localhost:5432`) for zero-cold-start college demos, selected solely via `DATABASE_URL`.
- **pg (`node-postgres`):** Connects our Express backend to PostgreSQL using a connection pool and plain parameterized SQL queries without an ORM.
- **pgcrypto (Added in Phase 8):** Provides `gen_random_uuid()` in PostgreSQL for persistent `conversations` IDs.

## AI (Embeddings & LLM, Added in Phase 2)
- **Google Gen AI SDK (`@google/genai`):** Official JavaScript SDK used behind our provider interfaces (`embedder.js`, `llm.js`) to call Gemini models.
- **`gemini-embedding-001`:** Free-tier Gemini text embedding model supporting `768`-dimensional output and `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY` task types.
- **`gemini-3.5-flash-lite`:** Fast free-tier Gemini text generation model (called with `MINIMAL` thinking level, low temperature `0.2`, and a `60s` timeout for snappy grounded Q&A; swappable via `LLM_MODEL` in `.env`, e.g., to `gemini-4-hydrogen`).

## Development, Testing & Evaluation
- **Git:** Tracks code changes cleanly across all 10 project phases.
- **npm:** Installs and manages frontend and backend dependencies and runs project scripts (`db:migrate`, `db:smoke`, `db:copy-from-neon`, `test:ingest`, `test:chat`, `test:stream`, `test:edge`, `test:security`, `eval:retrieval`, `eval:answers`).
- **Custom RAG Evaluation Scripts (Added in Phase 9):** Standalone plain-JS scripts in `server/scripts/` (`eval-retrieval.js`, `eval-answers.js`, `edge-tests.js`) that measure `Hit@k`, `MRR`, similarity threshold curves, LLM-as-judge groundedness, TTFT latency, and adversarial edge cases without third-party evaluation frameworks.
