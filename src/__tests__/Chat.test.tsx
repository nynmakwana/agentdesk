import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Chat from "../components/Chat";
import {
  sendChatMessage,
  sendChatMessageStream,
  StreamUnavailableError,
} from "../agent/client";
import { StreamEvent } from "../types";

vi.mock("../agent/client", async () => {
  const actual = await vi.importActual<typeof import("../agent/client")>(
    "../agent/client"
  );
  return {
    ...actual,
    sendChatMessage: vi.fn(),
    sendChatMessageStream: vi.fn(),
    fetchTickets: vi.fn().mockResolvedValue({ source: "memory", tickets: [] }),
    updateTicketStatusApi: vi.fn(),
  };
});

const mockedSendChat = vi.mocked(sendChatMessage);
const mockedSendStream = vi.mocked(sendChatMessageStream);

describe("Chat", () => {
  beforeEach(() => {
    mockedSendChat.mockReset();
    mockedSendStream.mockReset();
    // Default tests fall back cleanly to sendChatMessage unless testing streaming directly.
    mockedSendStream.mockRejectedValue(new StreamUnavailableError());
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("renders progressive streaming tool states and token deltas", async () => {
    const user = userEvent.setup();
    let emit: ((ev: StreamEvent) => void) | undefined;
    let resolveStream!: (val: {
      message: string;
      toolCalls: [];
      usage: { promptTokens: number; completionTokens: number; totalTokens: number };
      latencyMs: number;
      model: string;
    }) => void;

    mockedSendStream.mockImplementationOnce(
      ({ onEvent }) =>
        new Promise((resolve) => {
          emit = onEvent;
          resolveStream = resolve;
        })
    );

    render(<Chat />);
    await user.click(screen.getByRole("button", { name: /Where is my order ORD-001\?/i }));

    await waitFor(() => expect(emit).toBeDefined());

    act(() => {
      emit!({
        type: "tool_start",
        id: "s-1",
        toolName: "lookup_order",
        input: { orderId: "ORD-001" },
      });
    });

    expect(screen.getByText("lookup_order")).toBeInTheDocument();
    expect(screen.getByText("running")).toBeInTheDocument();

    act(() => {
      emit!({
        type: "tool_done",
        id: "s-1",
        toolName: "lookup_order",
        output: JSON.stringify({ found: true, status: "Shipped" }),
        status: "done",
        durationMs: 25,
      });
      emit!({ type: "token", delta: "Your order " });
      emit!({ type: "token", delta: "is on the way!" });
    });

    expect(screen.getByText("done")).toBeInTheDocument();
    expect(screen.getByText("25 ms")).toBeInTheDocument();
    expect(screen.getByText("Your order is on the way!")).toBeInTheDocument();

    act(() => {
      resolveStream({
        message: "Your order is on the way!",
        toolCalls: [],
        usage: { promptTokens: 40, completionTokens: 10, totalTokens: 50 },
        latencyMs: 180,
        model: "openai/gpt-oss-120b",
      });
    });

    expect(await screen.findByText("50 tokens")).toBeInTheDocument();
    expect(screen.getByText("180 ms")).toBeInTheDocument();
    expect(mockedSendChat).not.toHaveBeenCalled();
  });

  it("removes partial streamed bubble on error and retries without duplicating user message", async () => {
    const user = userEvent.setup();
    mockedSendStream
      .mockImplementationOnce(async ({ onEvent }) => {
        onEvent({ type: "token", delta: "Partial " });
        throw new Error("Stream interrupted.");
      })
      .mockRejectedValueOnce(new StreamUnavailableError());
    mockedSendChat.mockResolvedValueOnce({
      message: "Recovered cleanly.",
      toolCalls: [],
    });

    render(<Chat />);
    await user.type(screen.getByPlaceholderText(/Ask about orders/i), "Check ORD-005{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent(/Stream interrupted\./i);
    expect(screen.queryByText(/Partial/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Retry last message/i }));
    expect(await screen.findByText("Recovered cleanly.")).toBeInTheDocument();
    expect(screen.getAllByText("Check ORD-005")).toHaveLength(1);
  });

  it("renders welcome message and suggested prompts", () => {
    render(<Chat />);
    expect(
      screen.getByRole("heading", { name: /NAYAN's Project Retail Support/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/Where is my order ORD-001\?/i)).toBeInTheDocument();
    expect(screen.getByText(/No tool calls yet/i)).toBeInTheDocument();
  });

  it("sends a suggested prompt, displays tool trace, and tracks history", async () => {
    const user = userEvent.setup();
    mockedSendChat
      .mockResolvedValueOnce({
        message: "Your MacBook Pro is shipped and arrives tomorrow.",
        toolCalls: [
          {
            id: "call-1",
            toolName: "lookup_order",
            input: { orderId: "ORD-001" },
            output: JSON.stringify({ found: true, status: "Shipped" }),
            status: "done",
            durationMs: 12,
          },
        ],
        usage: { promptTokens: 100, completionTokens: 25, totalTokens: 125 },
        latencyMs: 320,
        model: "llama-3.3-70b-versatile",
      })
      .mockResolvedValueOnce({
        message: "Returns are accepted within 30 days.",
        toolCalls: [],
        usage: { promptTokens: 120, completionTokens: 20, totalTokens: 140 },
        latencyMs: 210,
      });

    render(<Chat />);

    await user.click(screen.getByRole("button", { name: /Where is my order ORD-001\?/i }));

    expect(
      await screen.findByText(/Your MacBook Pro is shipped and arrives tomorrow\./i)
    ).toBeInTheDocument();
    expect(screen.getByText("lookup_order")).toBeInTheDocument();
    expect(screen.getByText("1 tool call")).toBeInTheDocument();
    expect(screen.getByText("125 tokens")).toBeInTheDocument();
    expect(screen.getByText("320 ms")).toBeInTheDocument();

    const input = screen.getByPlaceholderText(/Ask about orders/i);
    await user.type(input, "What is your return policy?{Enter}");

    await waitFor(() => {
      expect(mockedSendChat).toHaveBeenCalledTimes(2);
    });

    expect(mockedSendChat.mock.calls[1][0].history).toEqual([
      { role: "user", content: "Where is my order ORD-001?" },
      {
        role: "assistant",
        content: "Your MacBook Pro is shipped and arrives tomorrow.",
      },
    ]);
    // Previous turn's tool trace remains visible.
    expect(screen.getByText("lookup_order")).toBeInTheDocument();
  });

  it("retries a failed request without duplicating the user message", async () => {
    const user = userEvent.setup();
    mockedSendChat
      .mockRejectedValueOnce(new Error("Request timed out. Please try again."))
      .mockResolvedValueOnce({
        message: "Recovered response.",
        toolCalls: [],
      });

    render(<Chat />);

    const input = screen.getByPlaceholderText(/Ask about orders/i);
    await user.type(input, "Check ORD-002{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Request timed out\. Please try again\./i
    );

    await user.click(screen.getByRole("button", { name: /Retry last message/i }));

    expect(await screen.findByText("Recovered response.")).toBeInTheDocument();
    expect(screen.getAllByText("Check ORD-002")).toHaveLength(1);
  });

  it("resets chat state when clicking New Chat", async () => {
    const user = userEvent.setup();
    mockedSendChat.mockResolvedValueOnce({
      message: "Order delivered.",
      toolCalls: [
        {
          id: "call-2",
          toolName: "lookup_order",
          input: { orderId: "ORD-003" },
          output: '{"found":true}',
          status: "done",
        },
      ],
    });

    render(<Chat />);

    await user.type(screen.getByPlaceholderText(/Ask about orders/i), "ORD-003{Enter}");
    expect(await screen.findByText("Order delivered.")).toBeInTheDocument();
    expect(screen.getByText("lookup_order")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Start a new conversation/i }));

    expect(screen.queryByText("Order delivered.")).not.toBeInTheDocument();
    expect(screen.getByText(/No tool calls yet/i)).toBeInTheDocument();
    expect(screen.getByText(/Where is my order ORD-001\?/i)).toBeInTheDocument();
  });
});
