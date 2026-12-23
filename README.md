# AgentDesk

**AI-Powered Customer Support Agent with Live Tool-Calling Trace**

![React](https://img.shields.io/badge/React-19-blue?style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178c6?style=flat-square)
![Vite](https://img.shields.io/badge/Vite-6-646cff?style=flat-square)
![AWS CDK](https://img.shields.io/badge/AWS-Lambda%20%2B%20API%20Gateway-orange?style=flat-square)
![Groq](https://img.shields.io/badge/LLM-Groq%20%2B%20gpt--oss--120b-purple?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-green?style=flat-square)

**Live Demo:** [https://agentdesk.amplify.app](https://agentdesk.amplify.app)

AgentDesk is a full-stack AI customer support demo for **NAYAN's Project Retail** (a fictional demo e-commerce store). It executes multi-step tool calling server-side through a pluggable provider adapter defaulting to **Groq (`openai/gpt-oss-120b`)**, with optional **Anthropic Claude (`@anthropic-ai/sdk`)** support via `LLM_PROVIDER=anthropic`, while keeping API credentials out of the browser and surfacing every tool call, latency metric, and token count in a live reasoning trace panel.

---

## Key Features

- **Real-time SSE streaming (`POST /chat/stream`)** — streams live `tool_start`, `tool_done`, `token`, and `done` events over a Lambda Function URL (`RESPONSE_STREAM`) and Vite dev middleware, with seamless fallback to buffered `POST /chat`
- **Read-only typed GraphQL API (`POST /graphql`)** — lightweight `graphql` endpoint exposing `order`, `orders`, `tickets`, and `kbArticles` with strict query length, depth, mutation, and introspection guards
- **Server-side multi-provider execution** — pluggable Groq (default) and optional Anthropic Claude SDK (`@anthropic-ai/sdk`) adapter; API keys stay strictly in Node/AWS Lambda (never bundled into client JavaScript)
- **Single source of truth** — local `npm run dev` runs the exact same Lambda handler (`infrastructure/lambda/index.js`) through a Vite middleware proxy
- **Multi-turn conversation memory** — sends sanitized conversation history (up to 10 recent turns) so follow-up questions keep context
- **Safe, bounded tool-calling loop** — capped at `MAX_AGENT_ITERATIONS` (default `5`), with strict input validation, safe JSON parsing, and unknown-tool fallbacks
- **Turn-grouped reasoning trace** — inspects tool inputs, pretty-printed JSON outputs, status badges, per-tool duration, copy button, and cumulative token usage
- **Human-in-the-loop Support Queue** — live **Support Queue** tab backed by Supabase `public.tickets` with priority, SLA window, linked `order_id`, and status transitions (`open` → `in_progress` → `resolved` → `closed`)
- **PII-redacted audit trail** — every tool call logs duration, status, redacted inputs, and output summary to `public.tool_audit_logs`
- **Multi-model eval harness** — 12 golden test cases across order lookup, policy grounding, escalation, multi-turn memory, and adversarial prompt injection (`npm run eval`, report in [EVALS.md](EVALS.md))
- **Safe Markdown rendering** — zero-dependency XSS-safe renderer for bold, italic, inline code, links, and lists (no `dangerouslySetInnerHTML`)
- **Resilient chat UX** — responsive split layout, `AbortController` timeouts, non-duplicating retry, IME-safe `Enter` handling, and one-click `New Chat` reset
- **Production-ready AWS CDK stack** — HTTP API v2, Lambda (Node 24), CloudWatch 14-day log retention, configurable CORS allowlist, and conservative stage throttling

---

## Architecture

```mermaid
flowchart LR
  U[Customer Browser] -->|POST /chat or /graphql| UI[React + TypeScript + Vite]
  U -.->|POST /chat/stream - SSE| SFU[Lambda Function URL - RESPONSE_STREAM]
  UI -->|Production: VITE_API_URL| APIGW[AWS API Gateway HTTP API v2]
  UI -->|Local Dev: /api/*| MW[Vite Dev Middleware]
  APIGW --> L[AWS Lambda: infrastructure/lambda/index.js]
  SFU --> SL[Streaming Lambda: index.streamHandler]
  MW --> L
  MW --> SL
  L --> GQL[Read-only GraphQL: graphql.js]
  L <-->|Provider adapter: LLM_PROVIDER| P{Groq / Anthropic}
  P -.->|default: groq| G[Groq API - openai/gpt-oss-120b]
  P -.->|optional: anthropic| A[Anthropic Claude SDK - claude-sonnet-5-6]
  L --> T1[lookup_order]
  L --> T2[search_knowledge_base]
  L --> T3[escalate_to_human]
  T1 & T2 & T3 --> DB[(Supabase PostgreSQL + RLS)]
  DB --> Q[Support Queue UI: GET/PATCH /tickets]
  DB --> AL[tool_audit_logs - PII Redacted]
```

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, TypeScript 5.7, Tailwind CSS, Vite 6 |
| AI Runtime | Pluggable adapter: Groq SDK (default, `GROQ_MODEL`) or Anthropic Claude SDK (`LLM_PROVIDER=anthropic`, `ANTHROPIC_MODEL`) |
| Backend | Node.js 24 AWS Lambda (HTTP API v2, REST API v1, `RESPONSE_STREAM` SSE, & read-only GraphQL) |
| Infrastructure | AWS CDK v2 (API Gateway HTTP API, Lambda, CloudWatch Logs) |
| Testing | Vitest, React Testing Library, jsdom |
| CI | GitHub Actions (typecheck, tests, build for frontend & infra) |

---

## Getting Started

### Prerequisites

- **Node.js 20+** (22 recommended)
- A **Groq API key** from [console.groq.com](https://console.groq.com) *(default provider)*
- *(Optional)* An **Anthropic API key** from [console.anthropic.com](https://console.anthropic.com) if switching to `LLM_PROVIDER=anthropic`

### Local Development

```bash
git clone https://github.com/nynmakwana/agentdesk.git
cd agentdesk

npm install
cp .env.example .env
# Edit .env and set GROQ_API_KEY=your_key_here
# Optional: switch to Anthropic Claude by setting:
#   LLM_PROVIDER=anthropic
#   ANTHROPIC_API_KEY=your_anthropic_key_here
#   ANTHROPIC_MODEL=claude-sonnet-5-6

npm run dev
```

Open `http://localhost:5173`. Requests to `/api/chat` and `/api/health` are handled directly by `infrastructure/lambda/index.js` on the dev server — no separate terminal needed and no API key exposed to the browser.

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite dev server with local Lambda API proxy |
| `npm run typecheck` | Run TypeScript type checks |
| `npm test` | Run Vitest unit & component tests |
| `npm run build` | Typecheck and build production frontend into `dist/` |
| `npm run preview` | Preview the built frontend locally |

---

## Try These Prompts

| Prompt | Tool Triggered |
| --- | --- |
| `"Where is my order ORD-001?"` | `lookup_order` |
| `"My item arrived broken — can I get a refund or replacement?"` | `search_knowledge_base` |
| `"I am very frustrated and need help with ORD-004, my name is John"` | `lookup_order` + `escalate_to_human` |

Available demo order IDs: `ORD-001` (Shipped), `ORD-002` (Processing), `ORD-003` (Delivered), `ORD-004` (Delayed), `ORD-005` (Cancelled).

---

## API Contract

### `GET /health`

```json
{
  "status": "ok",
  "provider": "groq",
  "model": "openai/gpt-oss-120b",
  "configured": true,
  "database": "supabase"
}
```

### `POST /chat`

Request:

```json
{
  "message": "Where is my order ORD-001?",
  "history": [
    { "role": "user", "content": "Hi" },
    { "role": "assistant", "content": "Hello! How can I help?" }
  ]
}
```

Response (`200 OK`):

```json
{
  "message": "Your MacBook Pro 14\" (ORD-001) has shipped via UPS...",
  "toolCalls": [
    {
      "id": "call_abc123",
      "toolName": "lookup_order",
      "input": { "orderId": "ORD-001" },
      "output": "{\"found\":true,\"orderId\":\"ORD-001\",\"status\":\"Shipped\",...}",
      "status": "done",
      "durationMs": 1
    }
  ],
  "usage": { "promptTokens": 420, "completionTokens": 68, "totalTokens": 488 },
  "provider": "groq",
  "model": "openai/gpt-oss-120b",
  "latencyMs": 740
}
```

---

### `GET /tickets` & `PATCH /tickets/{ticketId}`

Lists recent escalated tickets from `public.tickets` and transitions ticket status (`open`, `in_progress`, `resolved`, `closed`) for the Support Queue UI.

### `POST /chat/stream` (Server-Sent Events)

Accepts the same `{ message, history }` JSON payload as `POST /chat` and streams standard SSE frames (`data: <json>\n\n`, `Content-Type: text/event-stream`):

- `tool_start`: `{ "type": "tool_start", "id": "...", "toolName": "lookup_order", "input": { "orderId": "ORD-001" } }`
- `tool_done`: `{ "type": "tool_done", "id": "...", "toolName": "lookup_order", "output": "...", "status": "done", "durationMs": 42 }`
- `token`: `{ "type": "token", "delta": "Your order " }`
- `done`: `{ "type": "done", "message": "...", "toolCalls": [...], "usage": {...}, "provider": "groq", "model": "...", "latencyMs": 740 }`
- `error`: `{ "type": "error", "error": "..." }`

In production, set `VITE_STREAM_URL` to the CDK `StreamUrl` output (Lambda Function URL with `InvokeMode.RESPONSE_STREAM`). If unset or unavailable (`404`/`405`), the frontend automatically falls back to buffered `POST /chat`.

### `POST /graphql` (Read-Only)

Lightweight typed GraphQL endpoint (`graphql-js`) reusing existing Supabase/in-memory helpers with max query length (`2,000` chars), max depth (`4`), and mutation/introspection disabled:

```graphql
query GetOrder($id: ID!) {
  order(orderId: $id) {
    orderId
    status
    item
    carrier
    eta
  }
  tickets(status: "open") {
    ticketId
    priority
    status
  }
  kbArticles(query: "broken item refund") {
    id
    title
    sourceUrl
  }
}
```

---

## Evaluation & Production Rollout

See [EVALS.md](EVALS.md) for the full multi-model benchmark (`npm run eval`):

| Model | Pass Rate | Unthrottled Latency | Avg Tokens / Turn |
| --- | --- | --- | --- |
| `openai/gpt-oss-120b` | **11/12 (91.7%)** | **749 ms** | 1,638 |
| `openai/gpt-oss-20b` | **11/12 (91.7%)** | **752 ms** | **1,534** (-6.3%) |

**Enterprise rollout design:**
1. **Phase 1 — Shadow mode:** Run AgentDesk alongside human agents, compare tool calls against human actions, review `tool_audit_logs` weekly.
2. **Phase 2 — Assisted handoff:** Route policy/order lookups automatically; escalate refunds, delays, and frustrated customers into the `Support Queue`.
3. **Phase 3 — Guardrailed autonomy:** Gate rollout on eval pass-rate thresholds in CI, provisioned TPM limits (avoiding free-tier rate-limit backoff observed in evals), and instant `GROQ_MODEL` / kill-switch env overrides.

---

## Deploying to AWS

```bash
cd infrastructure
npm install

export GROQ_API_KEY="your_groq_api_key"
export ALLOWED_ORIGIN="https://your-frontend-domain.com"
# Optional: switch backend to Anthropic Claude
# export LLM_PROVIDER="anthropic"
# export ANTHROPIC_API_KEY="your_anthropic_api_key"
# export ANTHROPIC_MODEL="claude-sonnet-5-6"

npx cdk bootstrap   # first time per AWS account/region
npm run deploy
```

Copy the `ApiUrl` output from CDK and set `VITE_API_URL` in your frontend host (e.g. AWS Amplify, Vercel, Netlify, or S3 + CloudFront).

> **Note:** Demo orders, knowledge base articles, and escalation tickets in `infrastructure/lambda/tools.js` use in-memory data so the stack stays zero-cost to run. Replace `ORDERS`, `KNOWLEDGE_BASE`, and `tickets` with DynamoDB / your CRM / a vector store for production workloads.

---

## Project Structure

```text
agentdesk/
├── .github/
│   ├── workflows/ci.yml           # Frontend + CDK CI pipeline
│   ├── dependabot.yml
│   └── pull_request_template.md
├── infrastructure/
│   ├── bin/agentdesk.ts           # CDK app entry point
│   ├── lib/agentdesk-stack.ts     # API Gateway HTTP API v2 + Lambda stack
│   ├── lambda/
│   │   ├── index.js               # Hardened Lambda handler & agent loop
│   │   ├── tools.js               # Orders, scored KB search, escalation tickets
│   │   └── package.json           # Lambda runtime deps (groq-sdk, @anthropic-ai/sdk)
│   ├── cdk.json
│   ├── package.json
│   └── tsconfig.json
├── public/
│   └── manifest.json
├── src/
│   ├── __tests__/
│   │   ├── Chat.test.tsx          # Chat UI & retry/history tests
│   │   ├── ToolTrace.test.tsx     # Reasoning trace panel tests
│   │   └── backend.test.ts        # Tools & Lambda handler tests
│   ├── agent/client.ts            # Frontend API client with AbortController
│   ├── components/
│   │   ├── Chat.tsx               # Responsive chat UI
│   │   └── ToolTrace.tsx          # Turn-grouped tool trace panel
│   ├── test/setup.ts
│   ├── types/index.ts
│   ├── App.tsx
│   ├── index.css
│   └── main.tsx
├── .env.example
├── index.html
├── LICENSE
├── tailwind.config.js
├── tsconfig.json
└── vite.config.ts
```

---

## License

MIT — see [LICENSE](LICENSE).
