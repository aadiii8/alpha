# Phases 5 & 6 — Retrieval & Grounded Chat Evaluation Results

This document records the automated evaluation (`npm run test:chat`) of **Alpha**'s retrieval (`retrieveContext`, Neon `pgvector` cosine distance `<=>`, `SIMILARITY_THRESHOLD=0.58`) and grounded answer generation (`POST /api/chat`) against `ai_conversation_export.pdf`.

---

## 1. Per-Question Results Summary

- **Embedding Model:** `gemini-embedding-001` (`768` dimensions, `RETRIEVAL_QUERY`)
- **LLM Model:** `gemini-3.5-flash-lite` (`temperature: 0.2`, `thinkingLevel: MINIMAL`, `60s` timeout)
- **Similarity Threshold:** `0.58` (`k = 5`)

| ID | Question | Expected | Actual | Top Score | Response Time | Correct |
| --- | --- | --- | --- | --- | --- | --- |
| `q1` | What are the six curriculum modules of the LangGraph playlist? | `answer` | `grounded: true` (listed all 6 modules, cited `p. 1`) | `0.7184` | `2,765 ms` | Yes |
| `q2` | What are the core concepts of LangGraph mentioned in the document? | `answer` | `grounded: true` (listed all 6 concepts, cited `p. 1`) | `0.7240` | `3,032 ms` | Yes |
| `q3` | What does the export note say about inline image-search visual components and interactive UI elements? | `answer` | `grounded: true` (summarized export note, cited `p. 3`) | `0.7070` | `2,422 ms` | Yes |
| `q4` | What is the key caveat about learning LangGraph alone, and how does the document define Applied AI and AI Engineering? | `answer` | `grounded: true` (synthesized `p. 1` caveat + `p. 2` definitions) | `0.7999` | `3,128 ms` | Yes |
| `q5` | Which career roles are listed for combining Python, FastAPI, PostgreSQL, and Docker, and what are the six steps in the suggested learning order? | `answer` | `grounded: true` (4 roles from `p. 1` + 6 learning steps from `p. 2`) | `0.6748` | `3,371 ms` | Yes |
| `q6` | Who invented the World Wide Web and what is the boiling point of water at sea level? | `refuse` | `grounded: false` (`I could not find this in the document.`) | `0.5196` | `1,354 ms` | Yes |
| `q7` | What is the monthly subscription price of LangGraph Cloud Plus and which LangGraph version number is taught in the playlist? | `refuse` | `grounded: false` (`I could not find this in the document.`) | `0.7070` | `2,401 ms` | Yes |
| `q8` | How many GitHub stars does LangChain have and what is the token context window size of GPT-4o? | `refuse` | `grounded: false` (`I could not find this in the document.`) | `0.6205` | `2,417 ms` | Yes |
| `scope` | LangGraph question scoped via `documentIds` to `campus-bakery.txt` only | `refuse` | `grounded: false` (`I could not find this in the document.`) | `0.4935` | `1,416 ms` | Yes |

All input validation checks (`empty question -> 400`, `>1000 chars -> 400`, `non-existent documentIds -> 400 "Upload a document first"`) also passed.

---

## 2. Model Comparison (`gemini-4-hydrogen` vs. `gemini-3.5-flash-lite`)

Before finalizing `LLM_MODEL`, we benchmarked 3 identical chat requests (`"What are the core concepts of LangGraph mentioned in the document?"`, same 5 Neon chunks with `topScore = 0.7240`) on both models with a `60s` per-request timeout:

| Run | `gemini-4-hydrogen` (`thinkingLevel=LOW`) | `gemini-3.5-flash-lite` (`thinkingLevel=MINIMAL`) |
| --- | --- | --- |
| **Run 1** | `74,071 ms` (hit `503`, retried) — Correct, cites `(ai_conversation_export.pdf, p. 1)` | `1,666 ms` — Correct, cites `(ai_conversation_export.pdf, p. 1)` |
| **Run 2** | `72,407 ms` (`503` retries + `504` timeout: `"The model is taking too long, please try again"`) | `1,172 ms` — Correct, cites `(ai_conversation_export.pdf, p. 1)` |
| **Run 3** | `46,091 ms` — Correct, cites `(ai_conversation_export.pdf, p. 1)` | `1,563 ms` — Correct, cites `(ai_conversation_export.pdf, p. 1)` |

### Reason for Switching
- **Latency & Reliability:** `gemini-4-hydrogen` suffered repeated `503 UNAVAILABLE` high-demand errors and `504` timeouts (`46s–74s` per request; earlier full-suite `q5` failed after `273s` of retries).
- **Speedup:** `gemini-3.5-flash-lite` averaged **`1,467 ms`** (~40x faster), completed 3/3 requests with zero errors, and produced identical grounded answers and inline page citations. Both models remain swappable in one line via `LLM_MODEL` in `server/.env`.

---

## 3. Observations

1. **Threshold Calibration (`SIMILARITY_THRESHOLD = 0.58`):**
   - Answerable questions (`q1`–`q5`) scored between **`0.6748` and `0.7999`**.
   - Out-of-domain and wrong-document queries (`q6 = 0.5196`, `scope = 0.4935`) fell cleanly below `0.58`, so `/api/chat` refused them deterministically in `~1.4s` without spending an LLM call.
   - Near-miss in-domain refusals (`q7 = 0.7070`, `q8 = 0.6205`) scored **above `0.58`** because they share domain keywords (`LangGraph`, `LangChain`, `playlist`, `context window`) with the PDF. Raising the threshold above `0.70` to block `q7` would break valid multi-page question `q5` (`0.6748`). Therefore, **`0.58`** is the right cutoff: it blocks off-topic queries upfront while relying on the LLM's strict grounding prompt to refuse near-miss in-domain questions.
2. **Failure Cases & Limitations:**
   - **Minor citation drift on `q4`:** The LLM wrote `(ai_conversation_export.pdf, p. 2, p. 3)` for the `Applied AI` / `AI Engineering` bullets even though the 5 retrieved chunks only came from Pages 1 and 2 (`pages=[1,1,2,1,2]`). Returned `sources` metadata remains accurate because it comes directly from PostgreSQL.
   - **Single-turn only:** `/api/chat` is currently stateless and non-streaming; conversation history and SSE streaming are deferred to Phase 8.
   - **Semantic-only search:** Pure vector search works well for conceptual questions, but exact keyword/acronym lookups without semantic context may benefit from hybrid search in future work.

---

## 4. Full Output of `npm run test:chat`

```text
> alpha-server@0.1.0 test:chat
> node --env-file-if-exists=.env scripts/chat-test.js

Using existing PDF document in DB (id=5).

=== Eval Questions ===

[q1] expected=answer | topScore=0.7184 | grounded=true | time=2765ms
Q: What are the six curriculum modules of the LangGraph playlist?
A: * Agentic AI foundations (ai_conversation_export.pdf, p. 1) * LangGraph fundamentals (ai_conversation_export.pdf, p. 1) * Advanced concepts (ai_conversation_export.pdf, p. 1) * Building agents (ai_conversation_export.pdf, p. 1) * Agentic RAG (ai_conversation_export.pdf, p. 1) * Production/deployment (ai_conversation_export.pdf, p. 1)
Sources: ai_conversation_export.pdf p.1 (0.7184), ai_conversation_export.pdf p.1 (0.7051), ai_conversation_export.pdf p.1 (0.6712), ai_conversation_export.pdf p.1 (0.6686), ai_conversation_export.pdf p.1 (0.663)
PASS: a) q1 grounded=true and contains expected keyword (topScore=0.7184, time=2765ms)
PASS: c) q1 sources include ai_conversation_export.pdf p.1 (pages=[1,1,1,1,1])

[q2] expected=answer | topScore=0.7240 | grounded=true | time=3032ms
Q: What are the core concepts of LangGraph mentioned in the document?
A: Based on the document, the core concepts of LangGraph include: * Nodes (steps) (ai_conversation_export.pdf, p. 1) * Edges (connections) (ai_conversation_export.pdf, p. 1) * State (shared workflow information) (ai_conversation_export.pdf, p. 1) * Conditional routing (ai_conversation_export.pdf, p. 1) * Persistence (ai_conversation_export.pdf, p. 1) * Human-in-the-loop approval (ai_conversation_export.pdf, p. 1)
Sources: ai_conversation_export.pdf p.1 (0.724), ai_conversation_export.pdf p.1 (0.7136), ai_conversation_export.pdf p.1 (0.6933), ai_conversation_export.pdf p.1 (0.6692), ai_conversation_export.pdf p.1 (0.6426)
PASS: a) q2 grounded=true and contains expected keyword (topScore=0.7240, time=3032ms)
PASS: c) q2 sources include ai_conversation_export.pdf p.1 (pages=[1,1,1,1,1])

[q3] expected=answer | topScore=0.7070 | grounded=true | time=2422ms
Q: What does the export note say about inline image-search visual components and interactive UI elements?
A: The export note states that inline image-search visual components and interactive UI elements are represented by text descriptions rather than embedded as original chat widgets (ai_conversation_export.pdf, p. 3).
Sources: ai_conversation_export.pdf p.3 (0.707), ai_conversation_export.pdf p.1 (0.6439), ai_conversation_export.pdf p.2 (0.6233), ai_conversation_export.pdf p.2 (0.6193), ai_conversation_export.pdf p.1 (0.5904)
PASS: a) q3 grounded=true and contains expected keyword (topScore=0.7070, time=2422ms)
PASS: c) q3 sources include ai_conversation_export.pdf p.3 (pages=[3,1,2,2,1])

[q4] expected=answer | topScore=0.7999 | grounded=true | time=3128ms
Q: What is the key caveat about learning LangGraph alone, and how does the document define Applied AI and AI Engineering?
A: * The key caveat is that learning LangGraph alone does not make someone an AI engineer, as reliable system design, data handling, evaluation, testing, and deployment also matter (ai_conversation_export.pdf, p. 1). * Applied AI addresses the real research problem (ai_conversation_export.pdf, p. 2, p. 3). * AI Engineering is the work of building, testing, deploying, and maintaining it, involving the design, building, evaluation, deployment, and maintenance of AI-powered software (ai_conversation_export.pdf, p. 2, p. 3).
Sources: ai_conversation_export.pdf p.1 (0.7999), ai_conversation_export.pdf p.1 (0.7226), ai_conversation_export.pdf p.2 (0.7212), ai_conversation_export.pdf p.1 (0.7179), ai_conversation_export.pdf p.2 (0.7166)
PASS: a) q4 grounded=true and contains expected keyword (topScore=0.7999, time=3128ms)

[q5] expected=answer | topScore=0.6748 | grounded=true | time=3371ms
Q: Which career roles are listed for combining Python, FastAPI, PostgreSQL, and Docker, and what are the six steps in the suggested learning order?
A: Based on the provided document, the roles and learning order are as follows: *   **Career roles supported by combining Python, FastAPI, LangChain/LangGraph, PostgreSQL, vector databases, React/Next.js, and Docker:**     *   Generative AI Engineer (ai_conversation_export.pdf, p. 1)     *   AI Application Developer (ai_conversation_export.pdf, p. 1)     *   Agentic AI Engineer (ai_conversation_export.pdf, p. 1)     *   AI-focused Python Backend Developer (ai_conversation_export.pdf, p. 1) *   **Six steps in the suggested learning order:**     1. Python and software engineering: OOP, APIs, async programming, Git and databases (ai_conversation_export.pdf, p. 2)     2. ML fundamentals: NumPy, Pandas, Scikit-learn, regression, classification and evaluation (ai_conversation_export.pdf, p. 2)     3. Deep learning fundamentals: neural networks, PyTorch and embeddings (ai_conversation_export.pdf, p. 2)     4. Generative AI: LLMs, APIs, prompting, structured outputs, RAG and vector databases (ai_conversation_export.pdf, p. 2)     5. AI Engineering: FastAPI, testing, evaluation, Docker, deployment and monitoring (ai_conversation_export.pdf, p. 2)     6. Agentic AI: tool calling, LangChain, LangGraph, multi-agent workflows and human-in-the-loop (ai_conversation_export.pdf, p. 2)
Sources: ai_conversation_export.pdf p.1 (0.6748), ai_conversation_export.pdf p.2 (0.6529), ai_conversation_export.pdf p.1 (0.6501), ai_conversation_export.pdf p.2 (0.6426), ai_conversation_export.pdf p.1 (0.5991)
PASS: a) q5 grounded=true and contains expected keyword (topScore=0.6748, time=3371ms)

[q6] expected=refuse | topScore=0.5196 | grounded=false | time=1354ms
Q: Who invented the World Wide Web and what is the boiling point of water at sea level?
A: I could not find this in the document.
PASS: b) q6 grounded=false and exact refusal (topScore=0.5196, time=1354ms)

[q7] expected=refuse | topScore=0.7070 | grounded=false | time=2401ms
Q: What is the monthly subscription price of LangGraph Cloud Plus and which LangGraph version number is taught in the playlist?
A: I could not find this in the document.
PASS: b) q7 grounded=false and exact refusal (topScore=0.7070, time=2401ms)

[q8] expected=refuse | topScore=0.6205 | grounded=false | time=2417ms
Q: How many GitHub stars does LangChain have and what is the token context window size of GPT-4o?
A: I could not find this in the document.
PASS: b) q8 grounded=false and exact refusal (topScore=0.6205, time=2417ms)

=== Scoping & Validation Checks ===
[scope] topScore=0.4935 | grounded=false | time=1416ms | A: I could not find this in the document.
PASS: d) documentIds scoping excludes PDF and refuses LangGraph question (topScore=0.4935, time=1416ms)
PASS: e1) Empty question rejected with 400 (status=400)
PASS: e2) Question over 1000 chars rejected with 400 (status=400)
PASS: e3) Non-existent documentIds rejected with 400 ("Upload a document first") (status=400, error=Upload a document first)
```
