# Phase 2 — Proof of Concept Test Results

This document records the Phase 2 CLI proof-of-concept verification (`node poc/run.js <path-to-pdf> "<question>"`).

## Test Configuration
- **Test Document:** `ai_conversation_export.pdf` (`3` pages, `11` chunks, `7,171` characters, `~1,793` estimated tokens)
- **Chunking:** `800` characters max, `120` characters overlap, page-boundary isolated
- **Embedding Model:** `gemini-embedding-001` (`768` dimensions, `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY`)
- **LLM Model:** `gemini-4-hydrogen` (`temperature: 0.2`, `thinkingLevel: LOW`)
- **Top-K:** `4`

## Test Cases & Outcomes

### Test (a) — Single-Location Answer (First Run, Newly Embedded)
- **Question:** `"What are the core concepts of LangGraph mentioned in the document?"`
- **Cache Status:** `11 (newly embedded)`
- **Top Retrieved Chunk:** `[1] Score: 0.7223 | Page: 1 | Chunk #2`
- **Result:** Returned the 6 LangGraph concepts (`Nodes`, `Edges`, `State`, `Conditional routing`, `Persistence`, `Human-in-the-loop approval`) with citation `(Page 1)`. **PASS**

### Test (b) — Multi-Page Synthesis (Page 1 + Page 2)
- **Question:** `"What is the key caveat about learning LangGraph alone, and how does the document define Applied AI and AI Engineering?"`
- **Cache Status:** `11 (loaded from cache)`
- **Top Retrieved Chunks:**
  - `[1] Score: 0.7999 | Page: 1 | Chunk #4` (LangGraph caveat)
  - `[3] Score: 0.7212 | Page: 2 | Chunk #8` (Applied AI & AI Engineering definitions)
- **Result:** Synthesized both sections accurately with `(Page 1)` and `(Page 2)` citations. **PASS**

### Test (c) — Out-of-Scope Question (Strict Grounding Refusal)
- **Question:** `"Who invented the World Wide Web and what is the boiling point of water at sea level?"`
- **Cache Status:** `11 (loaded from cache)`
- **Top Retrieved Score:** `0.5196` (Page 3)
- **Result:** Returned exact fallback string: `"I could not find this in the document."` **PASS**

### Extra Check — Re-running Test (a) (Cache Verification)
- **Question:** `"What are the core concepts of LangGraph mentioned in the document?"`
- **Cache Status:** `11 (loaded from cache)`
- **Result:** Reused cached embeddings from `poc/.cache/ai_conversation_export.json` without calling the document embedding API again. **PASS**
