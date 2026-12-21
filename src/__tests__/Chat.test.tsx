import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Chat from "../components/Chat";
import { sendChatMessage } from "../agent/client";

vi.mock("../agent/client", () => ({
  sendChatMessage: vi.fn(),
  fetchTickets: vi.fn().mockResolvedValue({ source: "memory", tickets: [] }),
  updateTicketStatusApi: vi.fn(),
}));

const mockedSendChat = vi.mocked(sendChatMessage);

describe("Chat", () => {
  beforeEach(() => {
    mockedSendChat.mockReset();
    Element.prototype.scrollIntoView = vi.fn();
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
