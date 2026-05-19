export interface Message {
    id: string;
    role: "user" | "assistant";
    content: string;
    timestamp: Date;
  }
  
  export interface ToolCall {
    id: string;
    toolName: string;
    input: Record<string, string>;
    output: string;
    status: "running" | "done" | "error";
  }
  
  export interface AgentResponse {
    message: string;
    toolCalls: ToolCall[];
  }