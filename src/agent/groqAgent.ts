import Groq from "groq-sdk";
import { lookup_order, search_knowledge_base, escalate_to_human } from "./tools";
import { AgentResponse, ToolCall } from "../types";
import { v4 as uuidv4 } from "uuid";

const client = new Groq({
  apiKey: process.env.REACT_APP_GROQ_API_KEY || "",
  dangerouslyAllowBrowser: true,
});

const toolDefinitions = [
  {
    type: "function" as const,
    function: {
      name: "lookup_order",
      description: "Look up order status by order ID",
      parameters: {
        type: "object",
        properties: {
          orderId: {
            type: "string",
            description: "The order ID to look up e.g. ORD-001",
          },
        },
        required: ["orderId"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "search_knowledge_base",
      description: "Search help articles for customer questions about returns, shipping, cancellations, warranty",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "The customer question to search for",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "escalate_to_human",
      description: "Escalate the issue to a human agent when the problem is complex or customer is frustrated",
      parameters: {
        type: "object",
        properties: {
          reason: {
            type: "string",
            description: "Reason for escalation",
          },
          customerName: {
            type: "string",
            description: "Name of the customer",
          },
        },
        required: ["reason", "customerName"],
      },
    },
  },
];

export async function runAgent(
  userMessage: string,
  onToolCall: (tool: ToolCall) => void
): Promise<AgentResponse> {
  const messages: any[] = [
    {
      role: "system",
      content: `You are an AI customer support agent for Apex Retail, a Fortune 500 e-commerce company.
You help customers with order tracking, returns, shipping, and general inquiries.
Always be professional, concise, and helpful.
Use the available tools to find real information before responding.
If a customer seems very frustrated or the issue is complex, escalate to a human agent.`,
    },
    {
      role: "user",
      content: userMessage,
    },
  ];

  const toolCalls: ToolCall[] = [];

  while (true) {
    const response = await client.chat.completions.create({
      model: "llama-3.3-70b-versatile",
      messages,
      tools: toolDefinitions,
      tool_choice: "auto",
    });

    const message = response.choices[0].message;
    messages.push(message);

    if (!message.tool_calls || message.tool_calls.length === 0) {
      return {
        message: message.content || "I'm sorry, I could not process your request.",
        toolCalls,
      };
    }

    for (const toolCall of message.tool_calls) {
      const toolName = toolCall.function.name;
      const toolInput = JSON.parse(toolCall.function.arguments);

      const tc: ToolCall = {
        id: uuidv4(),
        toolName,
        input: toolInput,
        output: "",
        status: "running",
      };

      onToolCall(tc);

      let output = "";
      try {
        if (toolName === "lookup_order") {
          output = await lookup_order(toolInput.orderId);
        } else if (toolName === "search_knowledge_base") {
          output = await search_knowledge_base(toolInput.query);
        } else if (toolName === "escalate_to_human") {
          output = await escalate_to_human(toolInput.reason, toolInput.customerName);
        }
        tc.status = "done";
      } catch (e) {
        output = "Tool execution failed";
        tc.status = "error";
      }

      tc.output = output;
      onToolCall(tc);
      toolCalls.push(tc);

      messages.push({
        role: "tool",
        tool_call_id: toolCall.id,
        content: output,
      });
    }
  }
}