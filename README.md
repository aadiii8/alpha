# Alpha — RAG Knowledge Assistant

Alpha is a Retrieval-Augmented Generation (RAG) knowledge assistant built as a 3rd-year B.Tech AI & ML minor project. Users upload PDF, TXT, or DOCX documents and ask questions in a chat interface. Alpha answers strictly from the uploaded documents with source citations (file name + page number), or clearly states when the answer is not found.

## Tech Stack

- **Frontend:** React (Vite) + Tailwind CSS
- **Backend:** Node.js + Express (plain JavaScript, ES modules)
- **Database:** PostgreSQL + `pgvector` (Neon)
- **AI:** Gemini API (wrapped behind a swappable provider interface)
- **RAG Logic:** Custom chunking, retrieval, and prompting (no LangChain)

## Project Structure

```text
alpha/
├── client/                  # Vite + React + Tailwind starter
├── server/                  # Express API + RAG service placeholders
├── docs/
│   ├── architecture.md      # Pipelines, planned DB schema, planned REST API
│   └── tools.md             # Tool & library reference
├── PROJECT_CONTEXT.md       # Project rules, 10-phase roadmap, progress checklist
└── README.md
```

## Getting Started (Phase 1)

### 1. Run the Server

```bash
cd server
npm install
# Optional: copy .env.example to .env and adjust PORT if needed
npm run dev
```

Verify health endpoint: `http://localhost:5000/health` returns `{ "status": "ok" }`.

### 2. Run the Client

```bash
cd client
npm install
npm run dev
```

Open the local Vite URL printed in the terminal (typically `http://localhost:5173`) to see the **Alpha** starter page.

## Documentation

- [Project Context & Roadmap](PROJECT_CONTEXT.md)
- [Architecture, Schema & API Plan](docs/architecture.md)
- [Tools & Libraries](docs/tools.md)
