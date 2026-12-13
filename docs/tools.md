# Tools & Libraries Used in Alpha

This reference lists the core tools, platforms, and libraries used across the project with a one-line explanation for each.

## Runtime & Language
- **Node.js:** Runs our backend JavaScript server and proof-of-concept scripts outside the browser.
- **JavaScript (ES Modules):** Keeps both frontend and backend in one simple, consistent language without compilation overhead.

## Frontend
- **React:** Builds the interactive chat interface, file upload panel, and document list from reusable UI components.
- **Vite:** Provides a fast development server and production bundler for the React frontend.
- **Tailwind CSS:** Styles the user interface cleanly using utility classes without writing large custom CSS files.

## Backend
- **Express:** Handles HTTP routing, request parsing, and JSON responses for the REST API.
- **Multer (planned in Phase 4):** Receives uploaded PDF, TXT, and DOCX files via `multipart/form-data` requests.
- **CORS (planned when connecting client & server):** Allows the Vite frontend origin to call the Express API during development and deployment.

## Document Parsing (Planned in Phase 2 / 4)
- **pdf-parse / pdfjs-dist (to be finalized in Phase 2):** Extracts text and per-page content from uploaded PDF files.
- **mammoth (planned in Phase 4):** Extracts clean text from uploaded `.docx` Word documents.

## Database & Vector Search (Planned in Phase 3)
- **PostgreSQL:** Stores document metadata, text chunks, and chat records reliably in a relational database.
- **pgvector:** Adds vector storage and cosine similarity search directly inside PostgreSQL.
- **Neon:** Hosts our serverless PostgreSQL database with `pgvector` support on a free tier.
- **pg (`node-postgres`):** Connects our Express backend to PostgreSQL using plain SQL queries.

## AI (Embeddings & LLM, Planned in Phase 2)
- **Google Gemini API (`@google/genai` or REST `fetch`):** Generates semantic embeddings for text chunks/queries and produces grounded answers from retrieved context.

## Development & Version Control
- **Git:** Tracks code changes cleanly across all 10 project phases.
- **npm:** Installs and manages frontend and backend dependencies and runs project scripts.
