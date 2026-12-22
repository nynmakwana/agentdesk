"use strict";

const crypto = require("crypto");
const Groq = require("groq-sdk");
const Anthropic = require("@anthropic-ai/sdk");
const {
  toolDefinitions,
  anthropicToolDefinitions,
  executeTool,
  isSupabaseConfigured,
  listTickets,
  updateTicketStatus,
} = require("./tools");

const DEFAULT_PROVIDER = "groq";
const SUPPORTED_PROVIDERS = ["groq", "anthropic"];
const DEFAULT_MODEL = "openai/gpt-oss-120b";
const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-6";
const DEFAULT_ANTHROPIC_MAX_TOKENS = 1024;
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

let cachedGroqClient = null;
let cachedGroqApiKey = null;
let cachedAnthropicClient = null;
let cachedAnthropicApiKey = null;

function resolveProvider(override) {
  const raw = (override || process.env.LLM_PROVIDER || DEFAULT_PROVIDER)
    .toString()
    .trim()
    .toLowerCase();

  if (!SUPPORTED_PROVIDERS.includes(raw)) {
    const err = new Error(
      `Unsupported LLM_PROVIDER "${raw}". Supported values: ${SUPPORTED_PROVIDERS.join(", ")}.`
    );
    err.statusCode = 400;
    throw err;
  }

  return raw;
}

function getDefaultModel(provider) {
  if (provider === "anthropic") {
    return process.env.ANTHROPIC_MODEL || DEFAULT_ANTHROPIC_MODEL;
  }
  return process.env.GROQ_MODEL || DEFAULT_MODEL;
}

function isProviderConfigured(provider) {
  if (provider === "anthropic") {
    return Boolean(process.env.ANTHROPIC_API_KEY);
  }
  return Boolean(process.env.GROQ_API_KEY);
}

function getGroqClient() {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    const err = new Error(
      "Server is missing GROQ_API_KEY. Set GROQ_API_KEY in your environment before calling /chat."
    );
    err.statusCode = 503;
    throw err;
  }

  if (!cachedGroqClient || cachedGroqApiKey !== apiKey) {
    const GroqClient = Groq.default || Groq;
    cachedGroqClient = new GroqClient({ apiKey });
    cachedGroqApiKey = apiKey;
  }

  return cachedGroqClient;
}

function getAnthropicClient() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    const err = new Error(
      "Server is missing ANTHROPIC_API_KEY. Set ANTHROPIC_API_KEY in your environment before calling /chat."
    );
    err.statusCode = 503;
    throw err;
  }

  if (!cachedAnthropicClient || cachedAnthropicApiKey !== apiKey) {
    const AnthropicClient = Anthropic.default || Anthropic;
    cachedAnthropicClient = new AnthropicClient({ apiKey });
    cachedAnthropicApiKey = apiKey;
  }

  return cachedAnthropicClient;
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

async function executeValidatedToolCall(toolName, rawArgs, callId, toolRunner) {
  let parsedInput;
  let result;

  try {
    parsedInput =
      typeof rawArgs === "string" ? JSON.parse(rawArgs) : rawArgs;
    if (
      !parsedInput ||
      typeof parsedInput !== "object" ||
      Array.isArray(parsedInput)
    ) {
      throw new Error("Tool arguments must be a JSON object.");
    }
    result = await toolRunner(toolName, parsedInput);
  } catch (parseErr) {
    parsedInput =
      typeof rawArgs === "string" ? { raw: rawArgs } : { raw: String(rawArgs) };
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

  return {
    toolCallRecord: {
      id: callId || crypto.randomUUID(),
      toolName,
      input: parsedInput,
      output: result.output,
      status: result.status,
      durationMs: result.durationMs,
    },
    result,
  };
}

async function runGroqTurn({
  client,
  model,
  maxIterations,
  toolRunner,
  history,
  message,
  startedAt,
}) {
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...history,
    { role: "user", content: message },
  ];

  const toolCalls = [];
  const usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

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
        provider: "groq",
        model,
        latencyMs: Date.now() - startedAt,
      };
    }

    for (const toolCall of assistantMessage.tool_calls) {
      const toolName = toolCall?.function?.name || "unknown_tool";
      const rawArgs = toolCall?.function?.arguments || "{}";

      const { toolCallRecord, result } = await executeValidatedToolCall(
        toolName,
        rawArgs,
        toolCall?.id,
        toolRunner
      );

      toolCalls.push(toolCallRecord);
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
    provider: "groq",
    model,
    latencyMs: Date.now() - startedAt,
    maxIterationsReached: true,
  };
}

async function runAnthropicTurn({
  client,
  model,
  maxIterations,
  maxTokens,
  toolRunner,
  history,
  message,
  startedAt,
}) {
  const messages = [
    ...history,
    { role: "user", content: message },
  ];

  const toolCalls = [];
  const usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    const response = await client.messages.create({
      model,
      max_tokens: maxTokens,
      system: SYSTEM_PROMPT,
      tools: anthropicToolDefinitions,
      messages,
    });

    if (response?.usage) {
      usage.promptTokens += response.usage.input_tokens || 0;
      usage.completionTokens += response.usage.output_tokens || 0;
      usage.totalTokens = usage.promptTokens + usage.completionTokens;
    }

    const contentBlocks = response?.content;
    if (!Array.isArray(contentBlocks) || contentBlocks.length === 0) {
      throw new Error("Model returned an empty response.");
    }

    const toolUseBlocks = contentBlocks.filter(
      (block) => block && block.type === "tool_use"
    );

    if (toolUseBlocks.length === 0) {
      const replyText = contentBlocks
        .filter((block) => block && block.type === "text" && typeof block.text === "string")
        .map((block) => block.text)
        .join("\n")
        .trim();

      return {
        message:
          replyText ||
          "I'm sorry, I couldn't generate a response. Please try again.",
        toolCalls,
        usage,
        provider: "anthropic",
        model,
        latencyMs: Date.now() - startedAt,
      };
    }

    messages.push({ role: "assistant", content: contentBlocks });

    const toolResultBlocks = [];
    for (const block of toolUseBlocks) {
      const toolName = block.name || "unknown_tool";
      const rawArgs = block.input === undefined ? {} : block.input;

      const { toolCallRecord, result } = await executeValidatedToolCall(
        toolName,
        rawArgs,
        block.id,
        toolRunner
      );

      toolCalls.push(toolCallRecord);
      toolResultBlocks.push({
        type: "tool_result",
        tool_use_id: block.id,
        content: result.output,
        is_error: result.status === "error",
      });
    }

    messages.push({ role: "user", content: toolResultBlocks });
  }

  return {
    message:
      "I wasn't able to finish resolving this automatically within the allowed reasoning steps. Please provide your name if you'd like me to escalate to a human agent.",
    toolCalls,
    usage,
    provider: "anthropic",
    model,
    latencyMs: Date.now() - startedAt,
    maxIterationsReached: true,
  };
}

async function runAgentTurn(payload, deps = {}) {
  const validated = validateChatPayload(payload);
  if (validated.error) {
    const err = new Error(validated.error);
    err.statusCode = 400;
    throw err;
  }

  const provider = resolveProvider(deps.provider);
  const model = deps.model || getDefaultModel(provider);
  const maxIterations = deps.maxIterations || MAX_AGENT_ITERATIONS;
  const toolRunner = deps.executeTool || executeTool;
  const startedAt = Date.now();

  if (provider === "anthropic") {
    const client = deps.client || getAnthropicClient();
    const maxTokens =
      deps.maxTokens ||
      Number(process.env.ANTHROPIC_MAX_TOKENS) ||
      DEFAULT_ANTHROPIC_MAX_TOKENS;

    return runAnthropicTurn({
      client,
      model,
      maxIterations,
      maxTokens,
      toolRunner,
      history: validated.history,
      message: validated.message,
      startedAt,
    });
  }

  const client = deps.client || getGroqClient();
  return runGroqTurn({
    client,
    model,
    maxIterations,
    toolRunner,
    history: validated.history,
    message: validated.message,
    startedAt,
  });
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
    let provider;
    try {
      provider = resolveProvider();
    } catch (err) {
      return {
        statusCode: err?.statusCode || 400,
        headers,
        body: JSON.stringify({
          error: err instanceof Error ? err.message : "Invalid LLM_PROVIDER.",
        }),
      };
    }

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        status: "ok",
        provider,
        model: getDefaultModel(provider),
        configured: isProviderConfigured(provider),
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
exports.resolveProvider = resolveProvider;
exports.getDefaultModel = getDefaultModel;
exports.getHttpMethod = getHttpMethod;
exports.buildHeaders = buildHeaders;
exports.DEFAULT_PROVIDER = DEFAULT_PROVIDER;
exports.DEFAULT_MODEL = DEFAULT_MODEL;
exports.DEFAULT_ANTHROPIC_MODEL = DEFAULT_ANTHROPIC_MODEL;
exports.MAX_MESSAGE_LENGTH = MAX_MESSAGE_LENGTH;
exports.MAX_HISTORY_TURNS = MAX_HISTORY_TURNS;
exports.MAX_AGENT_ITERATIONS = MAX_AGENT_ITERATIONS;
