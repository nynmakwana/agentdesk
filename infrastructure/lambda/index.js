"use strict";

const crypto = require("crypto");
const Groq = require("groq-sdk");
const {
  toolDefinitions,
  executeTool,
  isSupabaseConfigured,
  listTickets,
  updateTicketStatus,
} = require("./tools");

const DEFAULT_MODEL = "openai/gpt-oss-120b";
const MAX_MESSAGE_LENGTH = 2000;
const MAX_HISTORY_TURNS = 10;
const MAX_AGENT_ITERATIONS = Number(process.env.MAX_AGENT_ITERATIONS) || 5;

const SYSTEM_PROMPT = `You are AgentDesk, an AI customer support agent for NAYAN's Project Retail, a demo e-commerce store.
You help customers with order tracking, returns, refunds, shipping, cancellations, warranties, damaged items, exchanges, price matching, and billing.

Guidelines:
- Always be empathetic, concise, accurate, and professional.
- Use the available tools to verify real order or policy details before answering.
- Always call search_knowledge_base for questions about returns, refunds, replacements, damaged or missing items, shipping, cancellations, warranties, price matching, billing, international shipping, gift cards, account security, or rewards — even if you also ask the customer for an order ID.
- When citing knowledge base policies, briefly reference the policy title or link when helpful.
- If a customer is frustrated, asks for a human, or needs manual account intervention, ask for their name (if unknown) and call escalate_to_human (include orderId if known).
- Never fabricate order statuses, tracking numbers, refund amounts, or policy rules.`;

let cachedClient = null;
let cachedApiKey = null;

function getGroqClient() {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    const err = new Error(
      "Server is missing GROQ_API_KEY. Set GROQ_API_KEY in your environment before calling /chat."
    );
    err.statusCode = 503;
    throw err;
  }

  if (!cachedClient || cachedApiKey !== apiKey) {
    const GroqClient = Groq.default || Groq;
    cachedClient = new GroqClient({ apiKey });
    cachedApiKey = apiKey;
  }

  return cachedClient;
}

function getHttpMethod(event) {
  return (
    event?.httpMethod ||
    event?.requestContext?.http?.method ||
    ""
  ).toUpperCase();
}

function getRequestPath(event) {
  return event?.rawPath || event?.path || "/";
}

function getAllowedOrigins() {
  const raw = process.env.ALLOWED_ORIGIN || "*";
  return raw
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function buildHeaders(requestOrigin) {
  const allowed = getAllowedOrigins();
  let corsOrigin = allowed[0] || "*";

  if (allowed.includes("*")) {
    corsOrigin = "*";
  } else if (requestOrigin && allowed.includes(requestOrigin)) {
    corsOrigin = requestOrigin;
  }

  return {
    "Access-Control-Allow-Origin": corsOrigin,
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
    "Content-Type": "application/json",
    Vary: "Origin",
  };
}

function parseJsonBody(event) {
  if (!event || event.body == null || event.body === "") {
    return null;
  }

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;

  if (typeof rawBody === "object") {
    return rawBody;
  }

  return JSON.parse(rawBody);
}

function sanitizeHistory(history) {
  if (!Array.isArray(history)) return [];

  return history
    .filter(
      (item) =>
        item &&
        (item.role === "user" || item.role === "assistant") &&
        typeof item.content === "string" &&
        item.content.trim().length > 0
    )
    .slice(-MAX_HISTORY_TURNS)
    .map((item) => ({
      role: item.role,
      content: item.content.trim().slice(0, MAX_MESSAGE_LENGTH),
    }));
}

function validateChatPayload(payload) {
  if (!payload || typeof payload !== "object") {
    return { error: "Request body must be a valid JSON object." };
  }

  const { message, history } = payload;
  if (typeof message !== "string" || !message.trim()) {
    return { error: "Field 'message' must be a non-empty string." };
  }

  const trimmed = message.trim();
  if (trimmed.length > MAX_MESSAGE_LENGTH) {
    return {
      error: `Field 'message' must not exceed ${MAX_MESSAGE_LENGTH} characters.`,
    };
  }

  return {
    message: trimmed,
    history: sanitizeHistory(history),
  };
}

async function runAgentTurn(payload, deps = {}) {
  const validated = validateChatPayload(payload);
  if (validated.error) {
    const err = new Error(validated.error);
    err.statusCode = 400;
    throw err;
  }

  const client = deps.client || getGroqClient();
  const model = deps.model || process.env.GROQ_MODEL || DEFAULT_MODEL;
  const maxIterations = deps.maxIterations || MAX_AGENT_ITERATIONS;
  const toolRunner = deps.executeTool || executeTool;

  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...validated.history,
    { role: "user", content: validated.message },
  ];

  const toolCalls = [];
  const usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  const startedAt = Date.now();

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    const response = await client.chat.completions.create({
      model,
      messages,
      tools: toolDefinitions,
      tool_choice: "auto",
    });

    if (response?.usage) {
      usage.promptTokens += response.usage.prompt_tokens || 0;
      usage.completionTokens += response.usage.completion_tokens || 0;
      usage.totalTokens += response.usage.total_tokens || 0;
    }

    const assistantMessage = response?.choices?.[0]?.message;
    if (!assistantMessage) {
      throw new Error("Model returned an empty response.");
    }

    messages.push(assistantMessage);

    if (
      !Array.isArray(assistantMessage.tool_calls) ||
      assistantMessage.tool_calls.length === 0
    ) {
      return {
        message:
          assistantMessage.content ||
          "I'm sorry, I couldn't generate a response. Please try again.",
        toolCalls,
        usage,
        model,
        latencyMs: Date.now() - startedAt,
      };
    }

    for (const toolCall of assistantMessage.tool_calls) {
      const toolName = toolCall?.function?.name || "unknown_tool";
      const rawArgs = toolCall?.function?.arguments || "{}";
      const callId = toolCall?.id || crypto.randomUUID();

      let parsedInput;
      let result;

      try {
        parsedInput =
          typeof rawArgs === "string" ? JSON.parse(rawArgs) : rawArgs;
        if (!parsedInput || typeof parsedInput !== "object" || Array.isArray(parsedInput)) {
          throw new Error("Tool arguments must be a JSON object.");
        }
        result = await toolRunner(toolName, parsedInput);
      } catch (parseErr) {
        parsedInput = { raw: String(rawArgs) };
        result = {
          output: JSON.stringify({
            error: `Invalid arguments for ${toolName}: ${
              parseErr instanceof Error ? parseErr.message : "Malformed JSON"
            }`,
          }),
          status: "error",
          durationMs: 0,
        };
      }

      toolCalls.push({
        id: callId,
        toolName,
        input: parsedInput,
        output: result.output,
        status: result.status,
        durationMs: result.durationMs,
      });

      messages.push({
        role: "tool",
        tool_call_id: toolCall.id,
        content: result.output,
      });
    }
  }

  return {
    message:
      "I wasn't able to finish resolving this automatically within the allowed reasoning steps. Please provide your name if you'd like me to escalate to a human agent.",
    toolCalls,
    usage,
    model,
    latencyMs: Date.now() - startedAt,
    maxIterationsReached: true,
  };
}

exports.handler = async (event) => {
  const requestOrigin = event?.headers?.origin || event?.headers?.Origin;
  const headers = buildHeaders(requestOrigin);
  const method = getHttpMethod(event);
  const path = getRequestPath(event);

  if (method === "OPTIONS") {
    return { statusCode: 204, headers, body: "" };
  }

  if (method === "GET" && path.endsWith("/health")) {
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        status: "ok",
        model: process.env.GROQ_MODEL || DEFAULT_MODEL,
        configured: Boolean(process.env.GROQ_API_KEY),
        database: isSupabaseConfigured() ? "supabase" : "memory",
      }),
    };
  }

  if (method === "GET" && path.endsWith("/tickets")) {
    try {
      const items = await listTickets();
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          source: isSupabaseConfigured() ? "supabase" : "memory",
          tickets: items,
        }),
      };
    } catch (error) {
      console.error(
        JSON.stringify({
          level: "error",
          path,
          message: error instanceof Error ? error.message : String(error),
        })
      );
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ error: "Failed to load tickets." }),
      };
    }
  }

  const ticketPatchMatch = path.match(/\/tickets\/([^/]+)$/);
  if (method === "PATCH" && ticketPatchMatch) {
    let patchBody;
    try {
      patchBody = parseJsonBody(event);
    } catch {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: "Request body must be valid JSON." }),
      };
    }

    try {
      const updated = await updateTicketStatus(
        decodeURIComponent(ticketPatchMatch[1]),
        patchBody?.status
      );
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ticket: updated }),
      };
    } catch (error) {
      const statusCode = error?.statusCode || 500;
      console.error(
        JSON.stringify({
          level: "error",
          path,
          statusCode,
          message: error instanceof Error ? error.message : String(error),
        })
      );
      return {
        statusCode,
        headers,
        body: JSON.stringify({
          error:
            statusCode < 500
              ? error.message
              : "Failed to update ticket status.",
        }),
      };
    }
  }

  if (method !== "POST") {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: `Method ${method || "UNKNOWN"} not allowed.` }),
    };
  }

  let payload;
  try {
    payload = parseJsonBody(event);
  } catch {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: "Request body must be valid JSON." }),
    };
  }

  try {
    const result = await runAgentTurn(payload);
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(result),
    };
  } catch (error) {
    const statusCode = error?.statusCode || 500;
    console.error(
      JSON.stringify({
        level: "error",
        path,
        statusCode,
        message: error instanceof Error ? error.message : String(error),
      })
    );

    const safeMessage =
      statusCode >= 500 && statusCode !== 503
        ? "An unexpected server error occurred. Please try again."
        : error instanceof Error
        ? error.message
        : "Request failed.";

    return {
      statusCode,
      headers,
      body: JSON.stringify({ error: safeMessage }),
    };
  }
};

exports.runAgentTurn = runAgentTurn;
exports.validateChatPayload = validateChatPayload;
exports.getHttpMethod = getHttpMethod;
exports.buildHeaders = buildHeaders;
exports.MAX_MESSAGE_LENGTH = MAX_MESSAGE_LENGTH;
exports.MAX_HISTORY_TURNS = MAX_HISTORY_TURNS;
exports.MAX_AGENT_ITERATIONS = MAX_AGENT_ITERATIONS;
