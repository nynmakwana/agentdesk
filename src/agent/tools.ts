export async function lookup_order(orderId: string): Promise<string> {
    await new Promise((r) => setTimeout(r, 800));
  
    const orders: Record<string, object> = {
      "ORD-001": { status: "Shipped", eta: "Tomorrow", item: "MacBook Pro" },
      "ORD-002": { status: "Processing", eta: "3 days", item: "iPhone 15" },
      "ORD-003": { status: "Delivered", eta: "Delivered", item: "AirPods Pro" },
    };
  
    const order = orders[orderId.toUpperCase()];
    if (!order) return `No order found with ID: ${orderId}`;
    return JSON.stringify(order);
  }
  
  export async function search_knowledge_base(query: string): Promise<string> {
    await new Promise((r) => setTimeout(r, 600));
  
    const articles = [
      {
        q: "return",
        a: "Returns accepted within 30 days. Visit apex-retail.com/returns to start.",
      },
      {
        q: "shipping",
        a: "Standard shipping 3-5 days. Express 1-2 days. Free over $50.",
      },
      {
        q: "cancel",
        a: "Orders can be cancelled within 2 hours of placement via your account.",
      },
      {
        q: "warranty",
        a: "All products carry a 1-year manufacturer warranty.",
      },
    ];
  
    const match = articles.find((a) => query.toLowerCase().includes(a.q));
    return match
      ? match.a
      : "I couldn't find a specific article. Please contact support@apex-retail.com.";
  }
  
  export async function escalate_to_human(
    reason: string,
    customerName: string
  ): Promise<string> {
    await new Promise((r) => setTimeout(r, 500));
    return `Ticket created. A human agent will contact ${customerName} within 2 hours regarding: "${reason}". Ticket ID: TKT-${Math.floor(Math.random() * 9000 + 1000)}`;
  }