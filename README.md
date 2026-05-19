# AgentDesk 🤖
### AI-Powered Customer Support Agent for Fortune 500 Companies

![AgentDesk](https://img.shields.io/badge/Built%20with-Groq%20%2B%20Llama%203.3-purple?style=for-the-badge)
![React](https://img.shields.io/badge/React-TypeScript-blue?style=for-the-badge)
![AWS](https://img.shields.io/badge/Deployed%20on-AWS%20Lambda-orange?style=for-the-badge)

> Built as part of the **Salesforce AI Builder Program** application. AgentDesk is a production-deployed AI agent that handles real customer support workflows using multi-step reasoning, live tool calls, and real-time escalation logic.

---

## 🎯 What it does

AgentDesk is an AI support agent embedded inside a Fortune 500 e-commerce company (Apex Retail). It doesn't just respond — it **takes action**:

- 📦 **Tracks orders** in real-time by calling a CRM lookup tool
- 📚 **Searches a knowledge base** to answer questions about returns, shipping, and warranties
- 🚨 **Escalates to a human agent** when a customer is frustrated or the issue is too complex
- 🔍 **Shows its reasoning live** — every tool call is visible in real-time in the Agent Trace panel

---

## 🧠 Architecture

```
User Message
     │
     ▼
React Frontend (TypeScript)
     │
     ▼
Groq API (Llama 3.3 70B) ◄──── System Prompt + Tool Definitions
     │
     ├──► lookup_order()          ← CRM simulation
     ├──► search_knowledge_base() ← Help article search
     └──► escalate_to_human()     ← Ticket creation
     │
     ▼
Final Response + Tool Trace
     │
     ▼
AWS Lambda + API Gateway (Production)
```

---

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React + TypeScript + Tailwind CSS |
| AI Model | Llama 3.3 70B via Groq API |
| Agent Tools | Custom function calling with real-time trace |
| Backend | AWS Lambda + API Gateway |
| Infrastructure | AWS CDK (Infrastructure as Code) |
| Deployment | AWS Amplify (Frontend) |

---

## ✨ Key Features

- **Multi-step agent loop** — the model reasons, calls tools, observes results, and reasons again before responding
- **Live reasoning trace** — right panel shows every tool call with input/output as it happens
- **Suggested questions** — one-click demo flows for showcasing to stakeholders
- **Error handling + retry** — production-grade resilience with timeout detection
- **Fully deployed** — live public URL, not just a local demo

---

## 🚀 Getting Started

### Prerequisites
- Node.js v18+
- Groq API key (free at [console.groq.com](https://console.groq.com))

### Local Development

```bash
# Clone the repo
git clone https://github.com/YOUR_USERNAME/agentdesk.git
cd agentdesk

# Install dependencies
npm install

# Add your API key
echo "REACT_APP_GROQ_API_KEY=your_key_here" > .env

# Start the app
npm start
```

App runs at `http://localhost:3000`

---

## 🧪 Try These Prompts

| Prompt | Tool Triggered |
|---|---|
| `"Where is my order ORD-001?"` | `lookup_order` |
| `"What is your return policy?"` | `search_knowledge_base` |
| `"I am very frustrated, my name is John"` | `escalate_to_human` |

---

## 📁 Project Structure

```
agentdesk/
├── src/
│   ├── agent/
│   │   ├── groqAgent.ts       ← Agent loop + tool calling logic
│   │   └── tools.ts           ← Tool implementations
│   ├── components/
│   │   ├── Chat.tsx           ← Main chat UI
│   │   └── ToolTrace.tsx      ← Live reasoning trace panel
│   ├── types/
│   │   └── index.ts           ← TypeScript interfaces
│   └── App.tsx
├── infrastructure/
│   ├── lambda/
│   │   └── index.js           ← AWS Lambda handler
│   ├── lib/
│   │   └── agentdesk-stack.ts ← CDK infrastructure stack
│   └── bin/
│       └── agentdesk.ts       ← CDK entry point
└── README.md
```

---

## 🔧 Agent Tool Definitions

```typescript
// Tool 1 — Order lookup
lookup_order(orderId: string): OrderStatus

// Tool 2 — Knowledge base search  
search_knowledge_base(query: string): Article

// Tool 3 — Human escalation
escalate_to_human(reason: string, customerName: string): TicketConfirmation
```