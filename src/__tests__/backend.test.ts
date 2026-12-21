import { createRequire } from "module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const tools = require("../../infrastructure/lambda/tools.js");
const lambda = require("../../infrastructure/lambda/index.js");

const originalSupabaseUrl = process.env.SUPABASE_URL;
const originalSupabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

afterEach(() => {
  if (originalSupabaseUrl === undefined) {
    delete process.env.SUPABASE_URL;
  } else {
    process.env.SUPABASE_URL = originalSupabaseUrl;
  }
  if (originalSupabaseKey === undefined) {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  } else {
    process.env.SUPABASE_SERVICE_ROLE_KEY = originalSupabaseKey;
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
