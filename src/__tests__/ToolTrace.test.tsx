import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ToolTrace from "../components/ToolTrace";

describe("ToolTrace", () => {
  it("renders empty state listing available tools", () => {
    render(<ToolTrace turns={[]} />);
    expect(screen.getByText(/No tool calls yet/i)).toBeInTheDocument();
    expect(screen.getByText("lookup_order")).toBeInTheDocument();
    expect(screen.getByText("search_knowledge_base")).toBeInTheDocument();
    expect(screen.getByText("escalate_to_human")).toBeInTheDocument();
  });

  it("renders turn-grouped tool calls with pretty JSON and latency", () => {
    render(
      <ToolTrace
        turns={[
          {
            id: "turn-1",
            prompt: "Where is ORD-001?",
            toolCalls: [
              {
                id: "tc-1",
                turnId: "turn-1",
                toolName: "lookup_order",
                input: { orderId: "ORD-001" },
                output: '{"status":"Shipped"}',
                status: "done",
                durationMs: 42,
              },
              {
                id: "tc-2",
                turnId: "turn-1",
                toolName: "bad_tool",
                input: {},
                output: '{"error":"Unknown tool"}',
                status: "error",
                durationMs: 1,
              },
            ],
          },
        ]}
      />
    );

    expect(screen.getByText(/Turn 1/i)).toBeInTheDocument();
    expect(screen.getByText("lookup_order")).toBeInTheDocument();
    expect(screen.getByText("42 ms")).toBeInTheDocument();
    expect(screen.getByText("done")).toBeInTheDocument();
    expect(screen.getByText("error")).toBeInTheDocument();
    expect(screen.getByText(/"status": "Shipped"/)).toBeInTheDocument();
  });
});
