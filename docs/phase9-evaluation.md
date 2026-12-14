# Alpha — Phase 9 Evaluation Report (Retrieval Experiments)

> **Status:** Partial checkpoint — **Experiments A and B are complete** (`0` live API calls from cached vectors). **Experiment C (end-to-end answers + LLM-judge + TTFT) and edge-case tests (`test:edge`) are pending** due to the Google AI Studio free-tier embedding daily quota (`1,000` requests/day per Google account).

---

## 1. Evaluation Setup

### Corpus (3 Documents, Stored Locally Outside Git)
| Document | Pages | Baseline Chunks (`800/120`) | Extracted Characters | Notes |
| --- | ---: | ---: | ---: | --- |
| `ai_conversation_export.pdf` | 3 | 11 | ~7,172 | Small conversational AI / LangGraph export retained from Phases 2–8 |
| `2005.11401_rag.pdf` | 19 | 120 | 69,696 | *Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks* (Lewis et al., 2020) |
| `1706.03762_attention.pdf` | 15 | 69 | 39,998 | *Attention Is All You Need* (Vaswani et al., 2017) |
| **Total** | **37** | **200** | **~116,866** | Tested corpus spans short notes + dense ML papers |

### Question Dataset (`docs/eval-set.json` — 36 Questions Total)
| Category | Count | Expected Behavior | Purpose |
| --- | ---: | --- | --- |
| `single-fact` | 8 | `answer` | Single-fact lookup (numbers, definitions, names) |
| `multi-chunk` | 5 | `answer` | Synthesis across multiple chunks or pages |
| `cross-document` | 3 | `answer` | Multi-document synthesis with no document scope filter |
| `table-figure` | 3 | `answer` | Specific table metrics, BLEU scores, or figure caption details |
| `follow-up` | 6 | `answer` | 3 two-turn conversational pairs (base question + pronoun follow-up) |
| `near-miss-refusal` | 5 | `refuse` | In-domain ML/LangGraph questions whose answers are absent from the PDFs |
| `out-of-domain-refusal` | 3 | `refuse` | Completely unrelated topics (e.g., cooking, movies, unrelated facts) |
| `non-english` | 3 | `answer` | Hinglish / Hindi questions grounded in English document text |
| **Total** | **36** | **28 answer / 8 refuse** | 33 standalone questions + 3 conversational turn-2 follow-ups |

### Models & Baseline Configuration (Unchanged in App)
- **Embedding model:** `gemini-embedding-001` (`768` dimensions, `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY`)
- **LLM model:** `gemini-3.5-flash-lite` (minimum supported thinking level, `temperature = 0.2`)
- **Current app defaults:** `CHUNK_SIZE = 800`, `CHUNK_OVERLAP = 120`, `top-k = 5`, `SIMILARITY_THRESHOLD = 0.58`

---

## 2. Experiment A: Chunk Size & Overlap Comparison (Retrieval Quality)

Evaluated via `npm run eval:retrieval` using cosine similarity across the `25` standalone answerable questions (raw JSON: [retrieval-eval.json](eval-results/retrieval-eval.json)).

> **Omitted configuration:** `1600/240` was omitted from the comparison after exhausting the Google AI Studio free-tier embedding limit (`1,000` requests/day) during cache population; partial `1600/240` cache files remain ignored in `eval/.cache/`.

![Experiment A: Chunk Size & Overlap Retrieval Quality](charts/chunk-size-comparison.png)

| Config (`size/overlap`) | Total Chunks | Avg Chunks / Doc | Hit@1 | Hit@3 | Hit@5 | MRR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `400/60` | 417 | 139.0 | 0.5600 (56.0%) | 0.6800 (68.0%) | 0.8000 (80.0%) | 0.6480 |
| `800/120` *(current default)* | 200 | 66.7 | **0.7200 (72.0%)** | 0.8400 (84.0%) | 0.8800 (88.0%) | 0.7833 |
| `1200/180` | **132** | **44.0** | 0.6800 (68.0%) | **0.9200 (92.0%)** | **0.9600 (96.0%)** | **0.7967** |
| `1600/240` | — | — | — | — | — | — |

### Findings & Chunk Size Recommendation
- `400/60` fragments definitions, hyperparameters, and table context across too many small chunks, resulting in the lowest `Hit@1` (`56.0%`), `Hit@5` (`80.0%`), and `MRR` (`0.6480`), while more than doubling embedding API usage (`417` chunks vs `200`).
- `800/120` achieves the best **`Hit@1` (`72.0%`)**, keeping top-1 precision high for tight single-fact queries.
- `1200/180` achieves the best **`Hit@3` (`92.0%`)**, **`Hit@5` (`96.0%`)**, and **`MRR` (`0.7967`)** while cutting total chunk embeddings by **34%** (`132` vs `200` chunks).
- **Recommendation:** Keep the app default at **`800/120`** for now until Experiment C checks whether larger `1200`-char chunks affect answer groundedness or citation specificity. If optimizing primarily for multi-chunk recall and free-tier embedding quota, `1200/180` is a strong candidate once Experiment C validates it.

---

## 3. Experiment B: Top-K & Similarity Threshold Calibration

All Experiment B numbers are measured on the `800/120` chunk configuration across all `33` standalone questions (`25` answerable, `8` refuse).

### Top-K Comparison (`25` Standalone Answerable Questions)
| `k` | Hit@k | MRR@k | Notes |
| ---: | ---: | ---: | --- |
| `3` | 0.8400 (84.0%) | 0.7733 | Tight prompt budget, misses 1 multi-chunk hit vs `k=5` |
| `5` *(current default)* | 0.8800 (88.0%) | 0.7833 | Good balance of context recall and prompt token efficiency |
| `8` | **0.9200 (92.0%)** | **0.7900** | +4% Hit@k recall at the cost of 60% more context passed to the LLM |

### Top-1 Similarity Score Distribution (`800/120`)
| Question Group | Count | Min | Median | Max |
| --- | ---: | ---: | ---: | ---: |
| Answerable | 25 | **0.6748** | 0.7586 | 0.8510 |
| All Refuse (`near-miss` + `out-of-domain`) | 8 | 0.4885 | 0.6577 | 0.7820 |
| — Near-miss Refusal *(in-domain)* | 5 | 0.6205 | 0.7046 | **0.7820** |
| — Out-of-domain Refusal | 3 | 0.4885 | 0.5196 | **0.5200** |

### Threshold Sweep (`0.50` to `0.70`)

![Experiment B: Threshold Sweep on 800/120 Chunks](charts/threshold-sweep.png)

| Threshold | Refusal Precision | Refusal Recall | False-Refusal Rate | Leak Rate (to LLM) |
| ---: | ---: | ---: | ---: | ---: |
| `0.50` | 1.0000 | 0.1250 | 0.0000 | 0.8750 |
| `0.52` | 1.0000 | 0.2500 | 0.0000 | 0.7500 |
| `0.54` | 1.0000 | 0.3750 | 0.0000 | 0.6250 |
| `0.56` | 1.0000 | 0.3750 | 0.0000 | 0.6250 |
| `0.58` *(current default)* | 1.0000 | 0.3750 | 0.0000 | 0.6250 |
| `0.60` | 1.0000 | 0.3750 | 0.0000 | 0.6250 |
| `0.62` | 1.0000 | 0.3750 | 0.0000 | 0.6250 |
| **`0.64`** | **1.0000** | **0.5000** | **0.0000** | **0.5000** |
| **`0.66`** | **1.0000** | **0.5000** | **0.0000** | **0.5000** |
| `0.68` | 0.8000 | 0.5000 | 0.0400 | 0.5000 |
| `0.70` | 0.8333 | 0.6250 | 0.0400 | 0.3750 |

### Threshold Recommendation
- Out-of-domain refusals (`max = 0.5200`) are cleanly blocked starting at `0.54`, whereas in-domain near-miss refusals score between `0.6205` and `0.7820` because they share vocabulary (`LangGraph`, `Adam`, `ROUGE-L`, `VRAM`) with the source papers.
- Moving `SIMILARITY_THRESHOLD` from `0.58` into **`0.64–0.66`** increases `Refusal Recall` from **`37.5%` to `50.0%`** and cuts `Leak Rate` from **`62.5%` to `50.0%`** while keeping **`False-Refusal Rate = 0.0%`** (every answerable question scored at least `0.6748`). Above `0.66` (`0.68–0.70`), false refusals begin (`4.0%`).
- **Recommendation:** Set `SIMILARITY_THRESHOLD` to **`0.64`** (or **`0.65`** as a midpoint) once Experiment C confirms that `0.64` does not drop supporting chunks on edge cases. App defaults remain unchanged at `0.58` in this partial checkpoint.

---

## 4. Experiment C and Edge Tests: Pending

> **Experiment C and edge tests: pending.**
> Both live evaluation scripts are implemented and ready to resume after the daily Gemini embedding quota resets.

### Quota Reset Information Observed from `429` Error
- **Quota metric:** `generativelanguage.googleapis.com/embed_content_free_tier_requests` (`limit: 1000` requests/day; observed across keys created under the same Google account)
- **Raw `RetryInfo` observed (`18:08 IST`, Dec 14, 2026):** `retryDelay: "69735s"` (`Please retry in 19h22m15.323217782s`)
- **Estimated reset window:** **`~13:30 IST` on Dec 15, 2026** (`00:00` Pacific Time)

### How to Run Once Quota Resets
Start the backend (`cd server && npm run dev`), then run each script in one command:
1. **`npm run eval:answers`** (`server/scripts/eval-answers.js`)
   - **Estimated live embedding calls:** `~40` total (`0` document embedding calls because all `200` chunks for the 3 papers are seeded directly into Neon from cached `800/120` vectors after SHA-256 + chunk-text verification; ~`40` query/stream embeddings).
   - **Resumable:** Progress checkpoints after every question to `docs/eval-results/answers-eval.partial.json`.
2. **`npm run test:edge`** (`server/scripts/edge-tests.js`)
   - **Estimated live embedding calls:** `~9` (`1` small prompt-injection `.txt` chunk + `8` query embeddings).

---

## 5. Honest Limitations Observed So Far

1. **Free-tier embedding quota (`1,000` requests/day):** Passing `contents: [N strings]` in one `embedContent` SDK call still counts as **`N` separate requests** against Google's `1,000`/day free-tier limit (and appears enforced per Google account rather than solely per API key). Indexing multiple long textbooks or sweeping many chunk configurations on one free-tier key quickly exhausts daily quota, which prevented completing the optional `1600/240` sweep and forced deferring Experiment C and `test:edge`.
2. **Near-miss semantic overlap (`0.6205–0.7820`):** Dense embeddings alone cannot distinguish an answered question from an unanswered near-miss question in the same topic (e.g., asking for an unmentioned hyperparameter or cloud price in a LangGraph/Transformer paper). Raising the threshold to `0.64–0.66` blocks half of the refusals deterministically, but the remaining `50%` leak to the LLM and rely on the Phase 6 grounding prompt to say `"I could not find this in the document."`
3. **Chunk size vs top-1 precision tradeoff:** `1200/180` boosts `Hit@5` (`96%`) and lowers chunk count by `34%`, but slightly lowers `Hit@1` (`68%` vs `72%` at `800/120`) because larger chunks blend multiple concepts into one vector.
4. **Heuristic page-level keyword hits in Experiment A:** Automated `hit@k` checks require an `expectedKeywords` substring match plus an `expectedPages` match; final end-to-end groundedness, hallucination rate, citation accuracy, and latency await Experiment C (`eval:answers`).
