import { createRequire } from "module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const tools = require("../../infrastructure/lambda/tools.js");
const lambda = require("../../infrastructure/lambda/index.js");

const ENV_KEYS = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "LLM_PROVIDER",
  "GROQ_API_KEY",
  "GROQ_MODEL",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_MODEL",
] as const;

const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
  }
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.LLM_PROVIDER;
  delete process.env.GROQ_MODEL;
  delete process.env.ANTHROPIC_MODEL;
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = savedEnv[key];
    }
  }
});

describe("Lambda tools", () => {
  it("looks up known orders case-insensitively", async () => {
    const result = JSON.parse(await tools.lookup_order(" ord-001 "));
    expect(result.found).toBe(true);
    expect(result.orderId).toBe("ORD-001");
    expect(result.status).toBe("Shipped");
  });

  it("returns structured not-found result for unknown order", async () => {
    const result = JSON.parse(await tools.lookup_order("ORD-999"));
    expect(result.found).toBe(false);
    expect(result.message).toMatch(/No order found/i);
  });

  it("matches knowledge base articles using synonym/keyword scoring", async () => {
    const damaged = JSON.parse(
      await tools.search_knowledge_base("my package arrived broken")
    );
    expect(damaged.found).toBe(true);
    expect(damaged.results[0].id).toBe("KB-105");
    expect(damaged.results[0].sourceUrl).toMatch(/^https:\/\//);

    const delivery = JSON.parse(
      await tools.search_knowledge_base("how long does delivery take")
    );
    expect(delivery.found).toBe(true);
    expect(delivery.results[0].id).toBe("KB-102");
  });

  it("creates high-priority escalation ticket for frustrated customer", async () => {
    const ticket = JSON.parse(
      await tools.escalate_to_human(
        "I am furious my item arrived damaged",
        "John Doe",
        "ORD-004"
      )
    );
    expect(ticket.created).toBe(true);
    expect(ticket.priority).toBe("high");
    expect(ticket.slaResponseWindow).toBe("30 minutes");
    expect(ticket.ticketId).toMatch(/^TKT-\d{6}$/);
    expect(ticket.orderId).toBe("ORD-004");
    expect(tools.tickets.has(ticket.ticketId)).toBe(true);
  });

  it("sends apikey-only for sb_secret_ keys and Bearer for legacy JWTs", () => {
    const secretHeaders = tools.buildSupabaseHeaders("sb_secret_example");
    expect(secretHeaders.apikey).toBe("sb_secret_example");
    expect(secretHeaders.Authorization).toBeUndefined();

    const jwtHeaders = tools.buildSupabaseHeaders("eyJhbGciOiJIUzI1NiJ9.test");
    expect(jwtHeaders.apikey).toBe("eyJhbGciOiJIUzI1NiJ9.test");
    expect(jwtHeaders.Authorization).toBe("Bearer eyJhbGciOiJIUzI1NiJ9.test");
  });

  it("redacts emails, card numbers, and phone numbers in audit payloads", () => {
    const redacted = tools.redactPii({
      note: "Contact john.doe@example.com or 415-555-0199, card 4242 4242 4242 1234",
    });
    expect(redacted.note).not.toContain("john.doe@example.com");
    expect(redacted.note).toContain("j***@example.com");
    expect(redacted.note).toContain("***-***-****");
    expect(redacted.note).toContain("****-****-****-1234");
  });

  it("lists and updates ticket status through Lambda routes", async () => {
    const created = JSON.parse(
      await tools.escalate_to_human("Delayed delivery", "Alex Rivera", "ORD-004")
    );
    const listRes = await lambda.handler({
      requestContext: { http: { method: "GET" } },
      rawPath: "/tickets",
    });
    expect(listRes.statusCode).toBe(200);
    const listed = JSON.parse(listRes.body).tickets;
    expect(listed.some((t: { ticketId: string }) => t.ticketId === created.ticketId)).toBe(true);

    const patchRes = await lambda.handler({
      requestContext: { http: { method: "PATCH" } },
      rawPath: `/tickets/${created.ticketId}`,
      body: JSON.stringify({ status: "in_progress" }),
    });
    expect(patchRes.statusCode).toBe(200);
    expect(JSON.parse(patchRes.body).ticket.status).toBe("in_progress");

    const badPatch = await lambda.handler({
      requestContext: { http: { method: "PATCH" } },
      rawPath: `/tickets/${created.ticketId}`,
      body: JSON.stringify({ status: "invalid_status" }),
    });
    expect(badPatch.statusCode).toBe(400);
  });

  it("returns error status for unknown tools without throwing", async () => {
    const result = await tools.executeTool("does_not_exist", {});
    expect(result.status).toBe("error");
    expect(JSON.parse(result.output).error).toMatch(/Unknown tool/i);
  });
});

describe("Lambda agent loop & handler", () => {
  it("validates chat payloads strictly", () => {
    expect(lambda.validateChatPayload(null).error).toBeDefined();
    expect(lambda.validateChatPayload({ message: "   " }).error).toBeDefined();
    expect(
      lambda.validateChatPayload({ message: "x".repeat(lambda.MAX_MESSAGE_LENGTH + 1) }).error
    ).toBeDefined();

    const ok = lambda.validateChatPayload({
      message: "  Hello  ",
      history: [
        { role: "system", content: "ignored" },
        { role: "user", content: "Hi" },
        { role: "assistant", content: "Hello!" },
      ],
    });
    expect(ok.error).toBeUndefined();
    expect(ok.message).toBe("Hello");
    expect(ok.history).toHaveLength(2);
  });

  it("executes multi-step tool calling and accumulates token usage", async () => {
    const create = vi
      .fn()
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "tc-1",
                  type: "function",
                  function: {
                    name: "lookup_order",
                    arguments: JSON.stringify({ orderId: "ORD-001" }),
                  },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 50, completion_tokens: 15, total_tokens: 65 },
      })
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              role: "assistant",
              content: "Your MacBook Pro is shipped.",
            },
          },
        ],
        usage: { prompt_tokens: 80, completion_tokens: 10, total_tokens: 90 },
      });

    const result = await lambda.runAgentTurn(
      { message: "Where is ORD-001?", history: [] },
      { client: { chat: { completions: { create } } } }
    );

    expect(result.message).toBe("Your MacBook Pro is shipped.");
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0].toolName).toBe("lookup_order");
    expect(result.toolCalls[0].status).toBe("done");
    expect(result.usage.totalTokens).toBe(155);
  });

  it("handles malformed tool call JSON gracefully instead of crashing", async () => {
    const create = vi
      .fn()
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "tc-bad",
                  type: "function",
                  function: {
                    name: "lookup_order",
                    arguments: "{invalid-json",
                  },
                },
              ],
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              role: "assistant",
              content: "Could you repeat your order ID?",
            },
          },
        ],
      });

    const result = await lambda.runAgentTurn(
      { message: "Where is my order?" },
      { client: { chat: { completions: { create } } } }
    );

    expect(result.toolCalls[0].status).toBe("error");
    expect(result.message).toMatch(/repeat your order ID/i);
  });

  it("stops runaway loops when maxIterations is reached", async () => {
    const create = vi.fn().mockResolvedValue({
      choices: [
        {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "tc-loop",
                type: "function",
                function: {
                  name: "lookup_order",
                  arguments: JSON.stringify({ orderId: "ORD-001" }),
                },
              },
            ],
          },
        },
      ],
    });

    const result = await lambda.runAgentTurn(
      { message: "Loop test" },
      { client: { chat: { completions: { create } } }, maxIterations: 2 }
    );

    expect(create).toHaveBeenCalledTimes(2);
    expect(result.maxIterationsReached).toBe(true);
  });

  it("supports HTTP API v2 events and health endpoint", async () => {
    const optionsRes = await lambda.handler({
      requestContext: { http: { method: "OPTIONS" } },
      rawPath: "/chat",
    });
    expect(optionsRes.statusCode).toBe(204);

    const healthRes = await lambda.handler({
      requestContext: { http: { method: "GET" } },
      rawPath: "/health",
    });
    expect(healthRes.statusCode).toBe(200);
    expect(JSON.parse(healthRes.body).status).toBe("ok");

    const badJsonRes = await lambda.handler({
      requestContext: { http: { method: "POST" } },
      rawPath: "/chat",
      body: "{oops",
    });
    expect(badJsonRes.statusCode).toBe(400);

    const methodNotAllowedRes = await lambda.handler({
      requestContext: { http: { method: "DELETE" } },
      rawPath: "/chat",
    });
    expect(methodNotAllowedRes.statusCode).toBe(405);
  });
});

describe("Anthropic Claude provider adapter", () => {
  it("converts tool definitions into Anthropic input_schema format", () => {
    const converted = tools.toAnthropicTools();
    expect(converted).toHaveLength(tools.toolDefinitions.length);
    for (const tool of converted) {
      expect(typeof tool.name).toBe("string");
      expect(typeof tool.description).toBe("string");
      expect(tool.input_schema).toBeDefined();
      expect(tool.input_schema.type).toBe("object");
      expect(tool.parameters).toBeUndefined();
    }
  });

  it("executes multi-step tool_use -> tool_result loop and accumulates tokens", async () => {
    const create = vi
      .fn()
      .mockResolvedValueOnce({
        content: [
          { type: "text", text: "Let me look up that order." },
          {
            type: "tool_use",
            id: "toolu_1",
            name: "lookup_order",
            input: { orderId: "ORD-001" },
          },
        ],
        usage: { input_tokens: 120, output_tokens: 35 },
      })
      .mockResolvedValueOnce({
        content: [
          { type: "text", text: "Your MacBook Pro (ORD-001) has shipped." },
        ],
        usage: { input_tokens: 210, output_tokens: 25 },
      });

    const result = await lambda.runAgentTurn(
      { message: "Where is ORD-001?", history: [] },
      {
        provider: "anthropic",
        model: "claude-sonnet-5-6",
        client: { messages: { create } },
      }
    );

    expect(create).toHaveBeenCalledTimes(2);
    expect(result.provider).toBe("anthropic");
    expect(result.model).toBe("claude-sonnet-5-6");
    expect(result.message).toBe("Your MacBook Pro (ORD-001) has shipped.");
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0].toolName).toBe("lookup_order");
    expect(result.toolCalls[0].status).toBe("done");
    expect(result.usage).toEqual({
      promptTokens: 330,
      completionTokens: 60,
      totalTokens: 390,
    });

    const secondCallArgs = create.mock.calls[1][0];
    expect(secondCallArgs.tools).toEqual(tools.anthropicToolDefinitions);
    expect(secondCallArgs.messages[1].role).toBe("assistant");
    expect(secondCallArgs.messages[2]).toMatchObject({
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "toolu_1",
          is_error: false,
        },
      ],
    });
  });

  it("handles malformed input and unknown tools safely on Anthropic path", async () => {
    const create = vi
      .fn()
      .mockResolvedValueOnce({
        content: [
          {
            type: "tool_use",
            id: "toolu_bad",
            name: "lookup_order",
            input: "{not-json",
          },
          {
            type: "tool_use",
            id: "toolu_unknown",
            name: "mystery_tool",
            input: {},
          },
        ],
        usage: { input_tokens: 40, output_tokens: 10 },
      })
      .mockResolvedValueOnce({
        content: [
          { type: "text", text: "Please provide a valid order ID." },
        ],
        usage: { input_tokens: 55, output_tokens: 12 },
      });

    const result = await lambda.runAgentTurn(
      { message: "Check my order" },
      {
        provider: "anthropic",
        client: { messages: { create } },
      }
    );

    expect(result.toolCalls).toHaveLength(2);
    expect(result.toolCalls[0].status).toBe("error");
    expect(result.toolCalls[1].status).toBe("error");
    expect(JSON.parse(result.toolCalls[1].output).error).toMatch(/Unknown tool/i);

    const followUp = create.mock.calls[1][0].messages[2];
    expect(followUp.content[0].is_error).toBe(true);
    expect(followUp.content[1].is_error).toBe(true);
    expect(result.message).toMatch(/valid order ID/i);
  });

  it("stops runaway Anthropic tool loops when maxIterations is reached", async () => {
    const create = vi.fn().mockResolvedValue({
      content: [
        {
          type: "tool_use",
          id: "toolu_loop",
          name: "lookup_order",
          input: { orderId: "ORD-001" },
        },
      ],
      usage: { input_tokens: 20, output_tokens: 5 },
    });

    const result = await lambda.runAgentTurn(
      { message: "Loop test" },
      {
        provider: "anthropic",
        client: { messages: { create } },
        maxIterations: 2,
      }
    );

    expect(create).toHaveBeenCalledTimes(2);
    expect(result.provider).toBe("anthropic");
    expect(result.maxIterationsReached).toBe(true);
  });

  it("routes LLM_PROVIDER=anthropic and returns 503 when ANTHROPIC_API_KEY is missing", async () => {
    process.env.LLM_PROVIDER = "anthropic";
    delete process.env.ANTHROPIC_API_KEY;

    const chatRes = await lambda.handler({
      requestContext: { http: { method: "POST" } },
      rawPath: "/chat",
      body: JSON.stringify({ message: "Hi" }),
    });
    expect(chatRes.statusCode).toBe(503);
    expect(JSON.parse(chatRes.body).error).toMatch(/ANTHROPIC_API_KEY/);
  });

  it("reports active provider, model, and configured state on GET /health", async () => {
    process.env.GROQ_API_KEY = "test-groq-key";
    const groqHealth = await lambda.handler({
      requestContext: { http: { method: "GET" } },
      rawPath: "/health",
    });
    expect(groqHealth.statusCode).toBe(200);
    expect(JSON.parse(groqHealth.body)).toMatchObject({
      status: "ok",
      provider: "groq",
      model: lambda.DEFAULT_MODEL,
      configured: true,
    });

    process.env.LLM_PROVIDER = "anthropic";
    delete process.env.ANTHROPIC_API_KEY;
    const anthropicMissing = await lambda.handler({
      requestContext: { http: { method: "GET" } },
      rawPath: "/health",
    });
    expect(anthropicMissing.statusCode).toBe(200);
    expect(JSON.parse(anthropicMissing.body)).toMatchObject({
      status: "ok",
      provider: "anthropic",
      model: lambda.DEFAULT_ANTHROPIC_MODEL,
      configured: false,
    });

    process.env.ANTHROPIC_API_KEY = "test-anthropic-key";
    process.env.ANTHROPIC_MODEL = "claude-haiku-5-5";
    const anthropicReady = await lambda.handler({
      requestContext: { http: { method: "GET" } },
      rawPath: "/health",
    });
    expect(anthropicReady.statusCode).toBe(200);
    expect(JSON.parse(anthropicReady.body)).toMatchObject({
      status: "ok",
      provider: "anthropic",
      model: "claude-haiku-5-5",
      configured: true,
    });
  });

  it("rejects unsupported LLM_PROVIDER values with 400", async () => {
    process.env.LLM_PROVIDER = "unknown-provider";
    const healthRes = await lambda.handler({
      requestContext: { http: { method: "GET" } },
      rawPath: "/health",
    });
    expect(healthRes.statusCode).toBe(400);
    expect(JSON.parse(healthRes.body).error).toMatch(/Unsupported LLM_PROVIDER/i);
  });
});

describe("Real-time SSE streaming", () => {
  it("emits tool_start, tool_done, token, and done events in order with streamed Groq chunks", async () => {
    async function* makeToolStream() {
      yield {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "call_stream_1",
                  type: "function",
                  function: { name: "lookup_", arguments: '{"order' },
                },
              ],
            },
          },
        ],
      };
      yield {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  function: { name: "order", arguments: 'Id":"ORD-001"}' },
                },
              ],
            },
          },
        ],
      };
      yield {
        usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 },
      };
    }

    async function* makeTextStream() {
      yield { choices: [{ delta: { content: "Your order " } }] };
      yield { choices: [{ delta: { content: "has shipped." } }] };
      yield {
        usage: { prompt_tokens: 60, completion_tokens: 5, total_tokens: 65 },
      };
    }

    const create = vi
      .fn()
      .mockResolvedValueOnce(makeToolStream())
      .mockResolvedValueOnce(makeTextStream());

    const events: Array<{ type: string; [key: string]: unknown }> = [];
    const result = await lambda.runAgentTurn(
      { message: "Where is ORD-001?", history: [] },
      {
        client: { chat: { completions: { create } } },
        stream: true,
        onEvent: (ev: { type: string; [key: string]: unknown }) => events.push(ev),
      }
    );

    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[0][0].stream).toBe(true);
    expect(events.map((e) => e.type)).toEqual([
      "tool_start",
      "tool_done",
      "token",
      "token",
      "done",
    ]);
    expect(events[0]).toMatchObject({
      type: "tool_start",
      id: "call_stream_1",
      toolName: "lookup_order",
      input: { orderId: "ORD-001" },
    });
    expect(events[1]).toMatchObject({
      type: "tool_done",
      id: "call_stream_1",
      status: "done",
    });
    expect(events[2]).toEqual({ type: "token", delta: "Your order " });
    expect(events[3]).toEqual({ type: "token", delta: "has shipped." });
    expect(result.message).toBe("Your order has shipped.");
    expect(result.usage.totalTokens).toBe(115);
  });

  it("formats SSE frames cleanly via handleStreamRequest and streamHandler fallback", async () => {
    const chunks: string[] = [];
    const meta = await lambda.handleStreamRequest(
      {
        httpMethod: "POST",
        path: "/chat/stream",
        body: JSON.stringify({ message: "   " }),
      },
      (chunk: string) => chunks.push(chunk)
    );
    expect(meta.statusCode).toBe(400);
    expect(meta.headers["Content-Type"]).toBe("text/event-stream");
    expect(chunks[0]).toMatch(/^data: \{.*"type":"error".*\}\n\n$/);

    const optionsRes = await lambda.streamHandler({
      httpMethod: "OPTIONS",
      path: "/chat/stream",
    });
    expect(optionsRes.statusCode).toBe(204);
  });
});

describe("Read-only GraphQL endpoint (POST /graphql)", () => {
  it("resolves order, orders, tickets, and kbArticles queries", async () => {
    await tools.escalate_to_human("Shipping delay", "GraphQL Tester", "ORD-004");

    const orderRes = await lambda.handler({
      requestContext: { http: { method: "POST" } },
      rawPath: "/graphql",
      body: JSON.stringify({
        query: `query($id: ID!) { order(orderId: $id) { orderId status item carrier } }`,
        variables: { id: "ORD-001" },
      }),
    });
    expect(orderRes.statusCode).toBe(200);
    expect(JSON.parse(orderRes.body).data.order).toMatchObject({
      orderId: "ORD-001",
      status: "Shipped",
      carrier: "UPS",
    });

    const missingOrder = await lambda.handler({
      requestContext: { http: { method: "POST" } },
      rawPath: "/graphql",
      body: JSON.stringify({
        query: `{ order(orderId: "ORD-999") { orderId } }`,
      }),
    });
    expect(missingOrder.statusCode).toBe(200);
    expect(JSON.parse(missingOrder.body).data.order).toBeNull();

    const listRes = await lambda.handler({
      requestContext: { http: { method: "POST" } },
      rawPath: "/graphql",
      body: JSON.stringify({
        query: `{
          orders(status: "Shipped") { orderId status }
          tickets(status: "open") { ticketId customerName status }
          kbArticles(query: "broken refund") { id title sourceUrl }
        }`,
      }),
    });
    expect(listRes.statusCode).toBe(200);
    const data = JSON.parse(listRes.body).data;
    expect(data.orders.length).toBeGreaterThanOrEqual(1);
    expect(data.orders.every((o: { status: string }) => o.status === "Shipped")).toBe(true);
    expect(data.tickets.some((t: { customerName: string }) => t.customerName === "GraphQL Tester")).toBe(true);
    expect(data.kbArticles.length).toBeGreaterThanOrEqual(1);
    expect(data.kbArticles.map((a: { id: string }) => a.id)).toContain("KB-105");
    expect(data.kbArticles.map((a: { id: string }) => a.id)).toContain("KB-101");
  });

  it("rejects mutations, introspection, invalid syntax, and oversized queries", async () => {
    const mutationRes = await lambda.handler({
      requestContext: { http: { method: "POST" } },
      rawPath: "/graphql",
      body: JSON.stringify({ query: `mutation { __typename }` }),
    });
    expect(mutationRes.statusCode).toBe(400);
    expect(JSON.parse(mutationRes.body).errors[0].message).toMatch(/read-only/i);

    const introspectionRes = await lambda.handler({
      requestContext: { http: { method: "POST" } },
      rawPath: "/graphql",
      body: JSON.stringify({ query: `{ __schema { types { name } } }` }),
    });
    expect(introspectionRes.statusCode).toBe(400);

    const oversizedRes = await lambda.handler({
      requestContext: { http: { method: "POST" } },
      rawPath: "/graphql",
      body: JSON.stringify({ query: `{ ${"a".repeat(2100)} }` }),
    });
    expect(oversizedRes.statusCode).toBe(400);
    expect(JSON.parse(oversizedRes.body).errors[0].message).toMatch(/maximum length/i);

    const badSyntaxRes = await lambda.handler({
      requestContext: { http: { method: "POST" } },
      rawPath: "/graphql",
      body: JSON.stringify({ query: `{ order( ` }),
    });
    expect(badSyntaxRes.statusCode).toBe(400);
  });
});
