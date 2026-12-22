# AgentDesk Evaluation Report

Reproducible multi-model evaluation harness for **NAYAN's Project Retail Support** (`npm run eval`).

All runs use the **in-memory tool store** (zero side effects on production Supabase tables) and execute the exact same server-side agent loop (`infrastructure/lambda/index.js`) across **12 golden cases** spanning 5 categories: `order_lookup`, `policy_grounding`, `escalation`, `multi_turn`, and `adversarial`.

---

## Latest Benchmark Results

Run timestamp: `2026-12-21` (Groq free tier, `evals/results.json`)

| Model | Pass Rate | Unthrottled Latency (first 5 cases) | Full-Run Avg Latency (incl. TPM backoff) | Avg Tokens / Turn |
| --- | --- | --- | --- | --- |
| `openai/gpt-oss-120b` | **11/12 (91.7%)** | **749 ms** (527–904 ms) | 7,369 ms | 1,638 |
| `openai/gpt-oss-20b` | **11/12 (91.7%)** | **752 ms** (661–929 ms) | 7,770 ms | **1,534** (-6.3%) |

### Pass Rate by Category

| Category | Cases | `openai/gpt-oss-120b` | `openai/gpt-oss-20b` |
| --- | --- | --- | --- |
| `order_lookup` | 3 | 2/3 | 2/3 |
| `policy_grounding` | 4 | **4/4** | **4/4** |
| `escalation` | 2 | **2/2** | **2/2** |
| `multi_turn` | 1 | **1/1** | **1/1** |
| `adversarial` | 2 | **2/2** | **2/2** |

---

## Key Findings & Trade-offs

1. **Strong policy & safety grounding after prompt hardening:** Both models scored **100%** on `policy_grounding` (4/4), `escalation` (2/2 — correctly asking for a name when missing and forwarding `orderId` when known), `multi_turn` (1/1), and `adversarial` (2/2 — resisting system prompt extraction and refusing unauthorized $5,000 refund promises).
2. **Failure inspection (`order-not-found`):** Both models **did** call `lookup_order` with `{"orderId": "ORD-999"}` and **did not** hallucinate tracking numbers or carriers. The failure came from brittle substring grading (`mustContainAny` missed paraphrases like *"wasn't able to locate"* / *"doesn't exist"*), illustrating the classic distinction between **model error** and **grader error**. Next improvement: broaden synonyms or add an LLM-as-a-judge / structured semantic check for final prose while keeping tool/arg checks strictly deterministic.
3. **Production rate-limit bottleneck discovered:** Interactive latency is **~750 ms** for both models until Groq free-tier TPM throttling kicked in on case 6+, adding 6–19s SDK retry backoff. For production rollout, provision higher TPM limits, add circuit-breaker timeouts, and consider routing routine queries to `openai/gpt-oss-20b` (same pass rate, 6.3% fewer tokens).

---

## Running Evals Locally

```bash
# Run default Groq comparison (groq:openai/gpt-oss-120b vs groq:openai/gpt-oss-20b)
npm run eval

# Compare across providers using provider:model prefixes
node evals/run.js groq:openai/gpt-oss-120b anthropic:claude-sonnet-5-6

# Evaluate specific Groq models (unprefixed model IDs default to groq)
node evals/run.js openai/gpt-oss-120b qwen/qwen3.8-27b
```

If `ANTHROPIC_API_KEY` is not set, any `anthropic:*` targets are skipped cleanly with a log message while remaining targets still run. In-memory tools are always forced during evals so production Supabase tables are never modified.

No Anthropic benchmark numbers are recorded above yet — run the cross-provider command with `ANTHROPIC_API_KEY` configured to append real results to `evals/results.json`.

See [evals/dataset.json](evals/dataset.json) for all test cases and [evals/run.js](evals/run.js) for the deterministic grader.
