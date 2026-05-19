const Groq = require("groq-sdk");

const client = new Groq.default({
  apiKey: process.env.GROQ_API_KEY,
});

const toolDefinitions = [
  {
    type: "function",
    function: {
      name: "lookup_order",
      description: "Look up order status by order ID",
      parameters: {
        type: "object",
        properties: {
          orderId: {
            type: "string",
            description: "The order ID e.g. ORD-001",
          },
        },
        required: ["orderId"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_knowledge_base",
      description: "Search help articles for customer questions",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "The customer question",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "escalate_to_human",
      description: "Escalate to a human agent",
      parameters: {
        type: "object",
        properties: {
          reason: { type: "string" },
          customerName: { type: "string" },
        },
        required: ["reason", "customerName"],
      },
    },
  },
];

function lookup_order(orderId) {
  const orders = {
    "ORD-001": { status: "Shipped", eta: "Tomorrow", item: "MacBook Pro" },
    "ORD-002": { status: "Processing", eta: "3 days", item: "iPhone 15" },
    "ORD-003": { status: "Delivered", eta: "Delivered", item: "AirPods Pro" },
  };
  const order = orders[orderId.toUpperCase()];
  if (!order) return `No order found with ID: ${orderId}`;
  return JSON.stringify(order);
}

function search_knowledge_base(query) {
  const articles = [
    { q: "return", a: "Returns accepted within 30 days. Visit apex-retail.com/returns." },
    { q: "shipping", a: "Standard 3-5 days. Express 1-2 days. Free over $50." },
    { q: "cancel", a: "Orders can be cancelled within 2 hours of placement." },
    { q: "warranty", a: "All products carry a 1-year manufacturer warranty." },
  ];
  const match = articles.find((a) => query.toLowerCase().includes(a.q));
  return match ? match.a : "Please contact support@apex-retail.com.";
}

function escalate_to_human(reason, customerName) {
  return `Ticket created. A human agent will contact ${customerName} within 2 hours regarding: "${reason}". Ticket ID: TKT-${Math.floor(Math.random() * 9000 + 1000)}`;
}

exports.handler = async (event) => {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "POST,OPTIONS",
    "Content-Type": "application/json",
  };

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers, body: "" };
  }

  try {
    const { message } = JSON.parse(event.body);

    const messages = [
      {
        role: "system",
        content: `You are an AI customer support agent for Apex Retail, a Fortune 500 e-commerce company.
Help customers with order tracking, returns, shipping, and general inquiries.
Always be professional, concise, and helpful.
Use tools to find real information before responding.
If a customer is frustrated or the issue is complex, escalate to a human agent.`,
      },
      { role: "user", content: message },
    ];

    const toolCalls = [];

    while (true) {
      const response = await client.chat.completions.create({
        model: "llama-3.3-70b-versatile",
        messages,
        tools: toolDefinitions,
        tool_choice: "auto",
      });

      const assistantMessage = response.choices[0].message;
      messages.push(assistantMessage);

      if (!assistantMessage.tool_calls || assistantMessage.tool_calls.length === 0) {
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            message: assistantMessage.content,
            toolCalls,
          }),
        };
      }

      for (const toolCall of assistantMessage.tool_calls) {
        const toolName = toolCall.function.name;
        const toolInput = JSON.parse(toolCall.function.arguments);

        let output = "";
        if (toolName === "lookup_order") {
          output = lookup_order(toolInput.orderId);
        } else if (toolName === "search_knowledge_base") {
          output = search_knowledge_base(toolInput.query);
        } else if (toolName === "escalate_to_human") {
          output = escalate_to_human(toolInput.reason, toolInput.customerName);
        }

        toolCalls.push({ toolName, input: toolInput, output });

        messages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: output,
        });
      }
    }
  } catch (error) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: error.message }),
    };
  }
};