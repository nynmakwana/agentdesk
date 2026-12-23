export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
}

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ToolCall {
  id: string;
  turnId: string;
  toolName: string;
  input: Record<string, unknown>;
  output: string;
  status: "running" | "done" | "error";
  durationMs?: number;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface AgentResponse {
  message: string;
  toolCalls: Omit<ToolCall, "turnId">[];
  usage?: TokenUsage;
  provider?: "groq" | "anthropic" | string;
  model?: string;
  latencyMs?: number;
  maxIterationsReached?: boolean;
}

export type StreamEvent =
  | {
      type: "tool_start";
      id: string;
      toolName: string;
      input: Record<string, unknown>;
    }
  | {
      type: "tool_done";
      id: string;
      toolName: string;
      output: string;
      status: "done" | "error";
      durationMs?: number;
    }
  | {
      type: "token";
      delta: string;
    }
  | ({
      type: "done";
    } & AgentResponse)
  | {
      type: "error";
      error: string;
    };

export type TicketStatus = "open" | "in_progress" | "resolved" | "closed";

export interface SupportTicket {
  ticketId: string;
  customerName: string;
  reason: string;
  priority: "low" | "normal" | "high";
  slaResponseWindow: string;
  status: TicketStatus;
  orderId: string | null;
  createdAt: string;
  updatedAt?: string;
}
