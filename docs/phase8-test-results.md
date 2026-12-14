# Phase 8 — Streaming, Chat History & Follow-Up Test Results

This document records the Phase 8 verification results across SSE streaming (`POST /api/chat/stream`), persistent PostgreSQL chat history (`/api/conversations`), follow-up question condensing (`condenseQuestion`), and regression suites (`test:chat`, `test:ingest`), plus live browser E2E testing.

---

## 1. Streaming & Time-to-First-Token (TTFT) Summary

- **Embedding Model:** `gemini-embedding-001` (`768` dimensions, `RETRIEVAL_QUERY`)
- **LLM Model (Condense & Stream):** `gemini-3.5-flash-lite` (`thinkingLevel: MINIMAL`, `condense` 15s timeout, `stream` 60s timeout)

| Check | Scenario | TTFT | Total Time | Result |
| --- | --- | --- | --- | --- |
| `a` | Stream grounded question (`6` token chunks, `sources -> token -> done`) | `4,074 ms` | `5,448 ms` | PASS |
| `b` | Stream out-of-domain refusal (threshold blocked; no LLM call) | `2,752 ms` | `4,042 ms` | PASS |
| `c` | Auto-create conversation + persist `user`/`assistant` messages with `sources` JSONB | — | — | PASS |
| `d` | Follow-up (`"Can you explain the third one in more detail?"` -> `"Can you explain the State concept in LangGraph in more detail?"`) | `6,478 ms` | — | PASS |
| `e` | Unsupported follow-up (`"How much does State in LangGraph cost per month in US dollars?"`) refused | — | — | PASS |
| `f` | Conversations CRUD (`GET` list/detail, `PATCH` rename, `DELETE` cascade `remainingMsgs=0`) | — | — | PASS |
| `g` | Mid-stream client abort (`AbortController.abort()`) leaves server healthy (`GET /health -> 200`) | — | — | PASS |

### Regression Suites
- **`npm run test:chat`:** All `8` evaluation questions (`q1`–`q8`), `documentIds` scoping, and `3` validation checks passed (`100%`).
- **`npm run test:ingest`:** All checks (`a`–`i` + retrieval sanity check) passed (`100%`).

---

## 2. Shared History Design Note
Alpha intentionally has no authentication/login system in this minor project. As a result, all conversations stored in Neon (`conversations` / `messages`) are shared by anyone accessing the same deployment; adding user accounts and per-user conversation filtering (`user_id`) is a straightforward future improvement.

---

## 3. Full Output of `npm run test:stream`

```text
> alpha-server@0.1.0 test:stream
> node --env-file-if-exists=.env scripts/stream-test.js

Using existing PDF document in DB (id=10).

[a] TTFT=4074ms | total=5448ms | tokens=6
Answer: * Agentic AI foundations (ai_conversation_export.pdf, p. 1) * LangGraph fundamentals (ai_conversation_export.pdf, p. 1) * Advanced concepts (ai_conversation_export.pdf, p. 1) * Building agents (ai_conversation_export.pdf, p. 1) * Agentic RAG (ai_conversation_export.pdf, p. 1) * Production/deployment (ai_conversation_export.pdf, p. 1)
PASS: a) Stream grounded question: sources->token(s)->done order & concatenated tokens match final answer (ttft=4074ms, total=5448ms)

[b] TTFT=2752ms | total=4042ms | grounded=false
PASS: b) Stream refusal question returns exact refusal and grounded=false (ttft=2752ms, total=4042ms)
PASS: c) Conversation created automatically and user/assistant messages saved with sources jsonb (convId=5dbb6b5f-edf7-48f4-846a-2d29ef168195, msgCount=2, sourcesCount=5)

[d] Follow-up standalone: "Can you explain the State concept in LangGraph in more detail?" | TTFT=6478ms
Answer: Based on the document, the State concept in LangGraph is defined as shared workflow information (ai_conversation_export.pdf, p. 1). The document gives no further detail.
PASS: d) Follow-up condenses to standalone mentioning LangGraph and answers grounded about State (standalone="Can you explain the State concept in LangGraph in more detail?", ttft=6478ms)

[e] Unsupported follow-up standalone: "How much does State in LangGraph cost per month in US dollars?" | grounded=false
PASS: e) Unsupported follow-up question is still refused (answer="I could not find this in the document.")
PASS: f) Conversations CRUD (GET list/detail, PATCH rename, DELETE cascade) (remainingMsgs=0)
PASS: g) Aborting mid-stream leaves server healthy (events=sources,token, health=200)
```
