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
const { handleGraphQLRequest } = require("./graphql");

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

function emitEvent(onEvent, event) {
  if (typeof onEvent === "function") {
    onEvent(event);
  }
}

function formatSseEvent(event) {
  return `data: ${JSON.stringify(event)}\n\n`;
}

async function executeValidatedToolCall(
  toolName,
  rawArgs,
  callId,
  toolRunner,
  onEvent
) {
  const id = callId || crypto.randomUUID();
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
    emitEvent(onEvent, { type: "tool_start", id, toolName, input: parsedInput });
    result = await toolRunner(toolName, parsedInput);
  } catch (parseErr) {
    parsedInput =
      typeof rawArgs === "string" ? { raw: rawArgs } : { raw: String(rawArgs) };
    emitEvent(onEvent, { type: "tool_start", id, toolName, input: parsedInput });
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

  emitEvent(onEvent, {
    type: "tool_done",
    id,
    toolName,
    output: result.output,
    status: result.status,
    durationMs: result.durationMs,
  });

  return {
    toolCallRecord: {
      id,
      toolName,
      input: parsedInput,
      output: result.output,
      status: result.status,
      durationMs: result.durationMs,
    },
    result,
  };
}

async function consumeGroqStream(streamResponse, onEvent) {
  let content = "";
  const toolCallMap = new Map();
  let usage = null;

  for await (const chunk of streamResponse) {
    if (chunk?.usage) {
      usage = chunk.usage;
    }

    const delta = chunk?.choices?.[0]?.delta;
    if (!delta) continue;

    if (typeof delta.content === "string" && delta.content.length > 0) {
      content += delta.content;
      emitEvent(onEvent, { type: "token", delta: delta.content });
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const part of delta.tool_calls) {
        const idx = typeof part?.index === "number" ? part.index : 0;
        const existing = toolCallMap.get(idx) || {
          id: "",
          type: "function",
          function: { name: "", arguments: "" },
        };
        if (part?.id) existing.id = part.id;
        if (part?.type) existing.type = part.type;
        if (part?.function?.name) {
          existing.function.name += part.function.name;
        }
        if (part?.function?.arguments) {
          existing.function.arguments += part.function.arguments;
        }
        toolCallMap.set(idx, existing);
      }
    }
  }

  const toolCalls = Array.from(toolCallMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, tc]) => ({
      id: tc.id || crypto.randomUUID(),
      type: tc.type || "function",
      function: tc.function,
    }));

  const assistantMessage = {
    role: "assistant",
    content: content || null,
    ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
  };

  return { assistantMessage, usage, streamedTokens: content.length > 0 };
}

async function runGroqTurn({
  client,
  model,
  maxIterations,
  toolRunner,
  history,
  message,
  startedAt,
  onEvent,
  useStream,
}) {
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...history,
    { role: "user", content: message },
  ];

  const toolCalls = [];
  const usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    const requestParams = {
      model,
      messages,
      tools: toolDefinitions,
      tool_choice: "auto",
      ...(useStream
        ? { stream: true, stream_options: { include_usage: true } }
        : {}),
    };

    const response = await client.chat.completions.create(requestParams);

    let assistantMessage;
    let iterationUsage;
    let streamedTokens = false;

    if (response && typeof response[Symbol.asyncIterator] === "function") {
      const consumed = await consumeGroqStream(response, onEvent);
      assistantMessage = consumed.assistantMessage;
      iterationUsage = consumed.usage;
      streamedTokens = consumed.streamedTokens;
    } else {
      iterationUsage = response?.usage;
      assistantMessage = response?.choices?.[0]?.message;
    }

    if (iterationUsage) {
      usage.promptTokens += iterationUsage.prompt_tokens || 0;
      usage.completionTokens += iterationUsage.completion_tokens || 0;
      usage.totalTokens += iterationUsage.total_tokens || 0;
    }

    if (!assistantMessage) {
      throw new Error("Model returned an empty response.");
    }

    messages.push(assistantMessage);

    if (
      !Array.isArray(assistantMessage.tool_calls) ||
      assistantMessage.tool_calls.length === 0
    ) {
      const finalText =
        assistantMessage.content ||
        "I'm sorry, I couldn't generate a response. Please try again.";
      if (onEvent && !streamedTokens && finalText) {
        emitEvent(onEvent, { type: "token", delta: finalText });
      }
      const finalResult = {
        message: finalText,
        toolCalls,
        usage,
        provider: "groq",
        model,
        latencyMs: Date.now() - startedAt,
      };
      emitEvent(onEvent, { type: "done", ...finalResult });
      return finalResult;
    }

    for (const toolCall of assistantMessage.tool_calls) {
      const toolName = toolCall?.function?.name || "unknown_tool";
      const rawArgs = toolCall?.function?.arguments || "{}";

      const { toolCallRecord, result } = await executeValidatedToolCall(
        toolName,
        rawArgs,
        toolCall?.id,
        toolRunner,
        onEvent
      );

      toolCalls.push(toolCallRecord);
      messages.push({
        role: "tool",
        tool_call_id: toolCall.id,
        content: result.output,
      });
    }
  }

  const maxIterResult = {
    message:
      "I wasn't able to finish resolving this automatically within the allowed reasoning steps. Please provide your name if you'd like me to escalate to a human agent.",
    toolCalls,
    usage,
    provider: "groq",
    model,
    latencyMs: Date.now() - startedAt,
    maxIterationsReached: true,
  };
  emitEvent(onEvent, { type: "done", ...maxIterResult });
  return maxIterResult;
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
  onEvent,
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

      const finalText =
        replyText ||
        "I'm sorry, I couldn't generate a response. Please try again.";
      if (onEvent && finalText) {
        emitEvent(onEvent, { type: "token", delta: finalText });
      }
      const finalResult = {
        message: finalText,
        toolCalls,
        usage,
        provider: "anthropic",
        model,
        latencyMs: Date.now() - startedAt,
      };
      emitEvent(onEvent, { type: "done", ...finalResult });
      return finalResult;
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
        toolRunner,
        onEvent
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

  const maxIterResult = {
    message:
      "I wasn't able to finish resolving this automatically within the allowed reasoning steps. Please provide your name if you'd like me to escalate to a human agent.",
    toolCalls,
    usage,
    provider: "anthropic",
    model,
    latencyMs: Date.now() - startedAt,
    maxIterationsReached: true,
  };
  emitEvent(onEvent, { type: "done", ...maxIterResult });
  return maxIterResult;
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
  const onEvent = typeof deps.onEvent === "function" ? deps.onEvent : null;
  const useStream = Boolean(deps.stream || onEvent);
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
      onEvent,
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
    onEvent,
    useStream,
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

  if (method === "POST" && path.endsWith("/graphql")) {
    let gqlPayload;
    try {
      gqlPayload = parseJsonBody(event);
    } catch {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({
          errors: [{ message: "Request body must be valid JSON." }],
        }),
      };
    }

    try {
      const gqlRes = await handleGraphQLRequest(gqlPayload);
      return {
        statusCode: gqlRes.statusCode,
        headers,
        body: JSON.stringify(gqlRes.body),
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
        body: JSON.stringify({
          errors: [{ message: "An unexpected GraphQL error occurred." }],
        }),
      };
    }
  }

  if (method === "POST" && path.endsWith("/chat/stream")) {
    const chunks = [];
    const meta = await handleStreamRequest(event, (chunk) => chunks.push(chunk));
    return {
      statusCode: meta.statusCode,
      headers: {
        ...headers,
        ...meta.headers,
      },
      body: chunks.join(""),
    };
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

async function handleStreamRequest(event, writeChunk, deps = {}) {
  const method = getHttpMethod(event);
  const path = getRequestPath(event);
  const sseHeaders = {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  };

  if (method === "OPTIONS") {
    return { statusCode: 204, headers: {} };
  }

  if (method !== "POST") {
    writeChunk(
      formatSseEvent({
        type: "error",
        error: `Method ${method || "UNKNOWN"} not allowed.`,
      })
    );
    return { statusCode: 405, headers: sseHeaders };
  }

  let payload;
  try {
    payload = parseJsonBody(event);
  } catch {
    writeChunk(
      formatSseEvent({
        type: "error",
        error: "Request body must be valid JSON.",
      })
    );
    return { statusCode: 400, headers: sseHeaders };
  }

  const validated = validateChatPayload(payload);
  if (validated.error) {
    writeChunk(formatSseEvent({ type: "error", error: validated.error }));
    return { statusCode: 400, headers: sseHeaders };
  }

  try {
    await runAgentTurn(payload, {
      ...deps,
      stream: true,
      onEvent: (ev) => writeChunk(formatSseEvent(ev)),
    });
    return { statusCode: 200, headers: sseHeaders };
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
    writeChunk(formatSseEvent({ type: "error", error: safeMessage }));
    return { statusCode, headers: sseHeaders };
  }
}

const rawAwsLambda = globalThis.awslambda;
const streamHandler =
  rawAwsLambda && typeof rawAwsLambda.streamifyResponse === "function"
    ? rawAwsLambda.streamifyResponse(async (event, responseStream) => {
        const sseHeaders = {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        };
        // Note: Lambda Function URL handles CORS headers when configured in CDK.
        const httpStream = rawAwsLambda.HttpResponseStream.from(responseStream, {
          statusCode: 200,
          headers: sseHeaders,
        });
        try {
          await handleStreamRequest(event, (chunk) => httpStream.write(chunk));
        } finally {
          httpStream.end();
        }
      })
    : async (event, responseStream) => {
        const chunks = [];
        const writer =
          responseStream && typeof responseStream.write === "function"
            ? (chunk) => responseStream.write(chunk)
            : (chunk) => chunks.push(chunk);
        const meta = await handleStreamRequest(event, writer);
        if (responseStream && typeof responseStream.end === "function") {
          responseStream.end();
        }
        return {
          statusCode: meta.statusCode,
          headers: {
            ...buildHeaders(event?.headers?.origin || event?.headers?.Origin),
            ...meta.headers,
          },
          body: chunks.join(""),
        };
      };

exports.streamHandler = streamHandler;
exports.handleStreamRequest = handleStreamRequest;
exports.formatSseEvent = formatSseEvent;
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
