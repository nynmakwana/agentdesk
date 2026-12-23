"use strict";

// In-memory fallback dataset used when SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set
// (e.g., offline unit tests and CI). When Supabase env vars are configured, all tools query Postgres.
const ORDERS = {
  "ORD-001": {
    orderId: "ORD-001",
    customerName: "Alex Morgan",
    status: "Shipped",
    eta: "Tomorrow by 8:00 PM",
    item: 'MacBook Pro 14"',
    carrier: "UPS",
    trackingNumber: "1Z999AA10123456784",
    total: "$1,999.00",
    orderedAt: "2026-12-18",
  },
  "ORD-002": {
    orderId: "ORD-002",
    customerName: "Priya Nair",
    status: "Processing",
    eta: "3 business days",
    item: "iPhone 16 Pro",
    carrier: "FedEx",
    trackingNumber: "Pending label creation",
    total: "$1,099.00",
    orderedAt: "2026-12-20",
  },
  "ORD-003": {
    orderId: "ORD-003",
    customerName: "Daniel Kim",
    status: "Delivered",
    eta: "Delivered Dec 19",
    item: "AirPods Pro (2nd Gen)",
    carrier: "USPS",
    trackingNumber: "9400111899223344556677",
    total: "$249.00",
    orderedAt: "2026-12-15",
  },
  "ORD-004": {
    orderId: "ORD-004",
    customerName: "John Carter",
    status: "Delayed",
    eta: "Expected in 2 days (weather delay)",
    item: 'LG 34" UltraWide Monitor',
    carrier: "UPS",
    trackingNumber: "1Z999AA10987654321",
    total: "$649.00",
    orderedAt: "2026-12-14",
  },
  "ORD-005": {
    orderId: "ORD-005",
    customerName: "Sofia Alvarez",
    status: "Cancelled",
    eta: "N/A — Refund issued",
    item: "Sony WH-1000XM5 Headphones",
    carrier: "N/A",
    trackingNumber: "N/A",
    total: "$349.00",
    orderedAt: "2026-12-16",
  },
};

const KNOWLEDGE_BASE = [
  {
    id: "KB-101",
    title: "Returns & Refunds Policy",
    keywords: ["return", "returns", "refund", "money back", "send back", "return window", "restocking"],
    content:
      "Most items can be returned within 30 days of delivery for a full refund in original condition. Start a prepaid return at nayan-retail.example/returns. Refunds are processed within 5-7 business days after inspection.",
    sourceUrl: "https://nayan-retail.example/help/returns",
  },
  {
    id: "KB-102",
    title: "Shipping Options & Delivery Times",
    keywords: ["shipping", "delivery", "deliver", "ship", "express", "standard", "overnight", "free shipping", "track", "eta"],
    content:
      "Standard shipping takes 3-5 business days (free on orders over $50). Express shipping takes 1-2 business days ($14.99). Overnight delivery is available on eligible items ordered before 2:00 PM ET ($29.99).",
    sourceUrl: "https://nayan-retail.example/help/shipping",
  },
  {
    id: "KB-103",
    title: "Order Cancellations & Modifications",
    keywords: ["cancel", "cancellation", "cancelled", "stop order", "change order", "modify"],
    content:
      "Orders can be cancelled within 2 hours of placement directly from your account dashboard. Once an order enters fulfillment or shipping, please refuse delivery or initiate a return after it arrives.",
    sourceUrl: "https://nayan-retail.example/help/cancellations",
  },
  {
    id: "KB-104",
    title: "Warranty & Extended Protection Coverage",
    keywords: ["warranty", "guarantee", "defect", "defective", "protection", "extended care", "coverage"],
    content:
      "All products include a 1-year manufacturer warranty covering hardware defects. Electronics are eligible for an optional 2-year ExtendedCare+ protection plan covering accidental damage.",
    sourceUrl: "https://nayan-retail.example/help/warranty",
  },
  {
    id: "KB-105",
    title: "Damaged, Defective, or Missing Items",
    keywords: ["damaged", "broken", "cracked", "missing", "wrong item", "incomplete", "lost package", "stolen"],
    content:
      "If your item arrives damaged, defective, or missing parts, report it within 7 days of delivery for a free replacement or instant refund. Orders marked delivered but missing for 24+ hours qualify for a priority carrier claim.",
    sourceUrl: "https://nayan-retail.example/help/damaged-or-missing",
  },
  {
    id: "KB-106",
    title: "Exchanges & Replacements",
    keywords: ["exchange", "replace", "replacement", "swap", "size", "color", "different model"],
    content:
      "Direct exchanges for a different size or color are free within 30 days of delivery. Your replacement ships immediately once the carrier scans your return label.",
    sourceUrl: "https://nayan-retail.example/help/exchanges",
  },
  {
    id: "KB-107",
    title: "Price Match Guarantee",
    keywords: ["price match", "cheaper", "discount", "lower price", "price drop", "competitor"],
    content:
      "NAYAN's Project Retail matches identical in-stock items sold by major retailers within 14 days of purchase. Submit the product URL and your order ID at nayan-retail.example/price-match.",
    sourceUrl: "https://nayan-retail.example/help/price-match",
  },
  {
    id: "KB-108",
    title: "Payment Methods & Billing",
    keywords: ["payment", "pay", "credit card", "debit", "billing", "invoice", "receipt", "charge", "apple pay"],
    content:
      "We accept Visa, Mastercard, Amex, Discover, PayPal, Apple Pay, and store gift cards. Cards are authorized at checkout and charged only when items ship. Download invoices anytime from Order History.",
    sourceUrl: "https://nayan-retail.example/help/billing",
  },
];

const tickets = new Map();

const HIGH_PRIORITY_TERMS = [
  "urgent",
  "angry",
  "frustrated",
  "furious",
  "broken",
  "damaged",
  "stolen",
  "fraud",
  "unauthorized",
  "chargeback",
  "lawyer",
  "lawsuit",
  "terrible",
  "unacceptable",
];

const toolDefinitions = [
  {
    type: "function",
    function: {
      name: "lookup_order",
      description:
        "Look up a NAYAN's Project Retail order's status, ETA, item, carrier, and tracking number by order ID.",
      parameters: {
        type: "object",
        properties: {
          orderId: {
            type: "string",
            description: "The order ID to look up, e.g. ORD-001",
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
      description:
        "Search NAYAN's Project Retail help articles for policies on returns, refunds, shipping, delivery, cancellations, warranty, damaged items, exchanges, price matching, billing, international shipping, gift cards, security, or rewards.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Keywords or question describing what the customer needs help with",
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
      description:
        "Create a support ticket and escalate to a human specialist when the issue is complex, requires account changes, or the customer is frustrated.",
      parameters: {
        type: "object",
        properties: {
          reason: {
            type: "string",
            description: "Clear summary of the issue and why escalation is needed",
          },
          customerName: {
            type: "string",
            description: "Full or first name of the customer",
          },
          orderId: {
            type: "string",
            description: "Optional related order ID, e.g. ORD-004",
          },
        },
        required: ["reason", "customerName"],
      },
    },
  },
];

function getSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !key) return null;
  return { url, key };
}

function isSupabaseConfigured() {
  return Boolean(getSupabaseConfig());
}

function buildSupabaseHeaders(key, extra = {}) {
  const headers = {
    apikey: key,
    "Content-Type": "application/json",
    ...extra,
  };
  // New sb_secret_ keys are opaque (not JWTs) and must only be sent in `apikey`.
  // Legacy service_role JWTs also need Authorization: Bearer.
  if (key.startsWith("eyJ")) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

async function supabaseRequest(path, options = {}) {
  const config = getSupabaseConfig();
  if (!config) {
    throw new Error("Supabase is not configured.");
  }

  const response = await fetch(`${config.url}/rest/v1/${path}`, {
    method: options.method || "GET",
    headers: buildSupabaseHeaders(config.key, options.headers),
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const detail =
      data && typeof data === "object" && data.message
        ? data.message
        : `HTTP ${response.status}`;
    throw new Error(`Supabase request failed: ${detail}`);
  }

  return data;
}

function formatCents(cents) {
  if (typeof cents !== "number" || Number.isNaN(cents)) return "$0.00";
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function lookup_order_memory(normalized) {
  const order = ORDERS[normalized];
  if (!order) {
    return JSON.stringify({
      found: false,
      source: "memory",
      orderId: normalized,
      message: `No order found with ID "${normalized}". Available demo order IDs: ${Object.keys(ORDERS).join(", ")}.`,
    });
  }
  return JSON.stringify({ found: true, source: "memory", ...order });
}

async function lookup_order(orderId) {
  if (typeof orderId !== "string" || !orderId.trim()) {
    throw new Error("orderId must be a non-empty string.");
  }

  const normalized = orderId.trim().toUpperCase();
  if (!isSupabaseConfigured()) {
    return lookup_order_memory(normalized);
  }

  const rows = await supabaseRequest(
    `orders?order_id=eq.${encodeURIComponent(
      normalized
    )}&select=order_id,customer_name,status,eta,item,carrier,tracking_number,total_cents,ordered_at&limit=1`
  );

  if (!Array.isArray(rows) || rows.length === 0) {
    return JSON.stringify({
      found: false,
      source: "supabase",
      orderId: normalized,
      message: `No order found with ID "${normalized}". Try ORD-001 through ORD-020.`,
    });
  }

  const row = rows[0];
  return JSON.stringify({
    found: true,
    source: "supabase",
    orderId: row.order_id,
    customerName: row.customer_name,
    status: row.status,
    eta: row.eta,
    item: row.item,
    carrier: row.carrier,
    trackingNumber: row.tracking_number,
    total: formatCents(row.total_cents),
    orderedAt: row.ordered_at,
  });
}

function tokenize(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 1);
}

function search_knowledge_base_memory(query) {
  const normalizedQuery = query.toLowerCase();
  const queryTokens = tokenize(query);

  const scored = KNOWLEDGE_BASE.map((article) => {
    let score = 0;

    for (const kw of article.keywords) {
      if (normalizedQuery.includes(kw)) {
        score += kw.includes(" ") ? 5 : 3;
      } else {
        for (const token of queryTokens) {
          if (kw.includes(token) || token.includes(kw)) {
            score += 1;
          }
        }
      }
    }

    const titleTokens = tokenize(article.title);
    for (const token of queryTokens) {
      if (titleTokens.includes(token)) {
        score += 2;
      }
    }

    return { article, score };
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2);

  if (scored.length === 0) {
    return JSON.stringify({
      found: false,
      source: "memory",
      results: [],
      message:
        "No matching help article found. Please contact support@nayan-retail.example or ask me to escalate to a human agent.",
    });
  }

  return JSON.stringify({
    found: true,
    source: "memory",
    results: scored.map(({ article, score }) => ({
      id: article.id,
      title: article.title,
      content: article.content,
      sourceUrl: article.sourceUrl,
      relevanceScore: score,
    })),
  });
}

async function search_knowledge_base(query) {
  if (typeof query !== "string" || !query.trim()) {
    throw new Error("query must be a non-empty string.");
  }

  const trimmed = query.trim();
  if (!isSupabaseConfigured()) {
    return search_knowledge_base_memory(trimmed);
  }

  const rows = await supabaseRequest("rpc/search_kb_articles", {
    method: "POST",
    body: {
      query_text: trimmed,
      max_results: 3,
    },
  });

  if (!Array.isArray(rows) || rows.length === 0) {
    return JSON.stringify({
      found: false,
      source: "supabase",
      results: [],
      message:
        "No matching help article found. Please contact support@nayan-retail.example or ask me to escalate to a human agent.",
    });
  }

  return JSON.stringify({
    found: true,
    source: "supabase",
    results: rows.map((row) => ({
      id: row.id,
      title: row.title,
      content: row.content,
      sourceUrl: row.source_url,
      relevanceScore: Number(Number(row.relevance_score || 0).toFixed(4)),
    })),
  });
}

function generateTicketId() {
  const randomPart = Math.floor(100000 + Math.random() * 900000);
  return `TKT-${randomPart}`;
}

async function escalate_to_human(reason, customerName, orderId) {
  if (typeof reason !== "string" || !reason.trim()) {
    throw new Error("reason must be a non-empty string.");
  }
  if (typeof customerName !== "string" || !customerName.trim()) {
    throw new Error("customerName must be a non-empty string.");
  }

  const normalizedReason = reason.trim();
  const normalizedName = customerName.trim();
  const normalizedOrderId =
    typeof orderId === "string" && orderId.trim()
      ? orderId.trim().toUpperCase()
      : null;
  const lowerReason = normalizedReason.toLowerCase();
  const priority = HIGH_PRIORITY_TERMS.some((term) => lowerReason.includes(term))
    ? "high"
    : "normal";
  const sla = priority === "high" ? "30 minutes" : "2 hours";
  const ticketId = generateTicketId();

  if (!isSupabaseConfigured()) {
    const ticket = {
      ticketId,
      customerName: normalizedName,
      reason: normalizedReason,
      priority,
      slaResponseWindow: sla,
      status: "open",
      orderId: normalizedOrderId,
      createdAt: new Date().toISOString(),
    };
    tickets.set(ticketId, ticket);

    return JSON.stringify({
      created: true,
      source: "memory",
      ...ticket,
      message: `Ticket ${ticketId} created (${priority} priority). A human agent will contact ${normalizedName} within ${sla}.`,
    });
  }

  // Only link order_id if it actually exists so the FK constraint won't fail on typos.
  let verifiedOrderId = null;
  if (normalizedOrderId) {
    const match = await supabaseRequest(
      `orders?order_id=eq.${encodeURIComponent(normalizedOrderId)}&select=order_id&limit=1`
    );
    if (Array.isArray(match) && match.length > 0) {
      verifiedOrderId = match[0].order_id;
    }
  }

  const inserted = await supabaseRequest("tickets", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: {
      ticket_id: ticketId,
      customer_name: normalizedName,
      reason: normalizedReason,
      priority,
      sla_response_window: sla,
      status: "open",
      order_id: verifiedOrderId,
    },
  });

  const saved = Array.isArray(inserted) && inserted[0] ? inserted[0] : null;
  return JSON.stringify({
    created: true,
    source: "supabase",
    ticketId: saved?.ticket_id || ticketId,
    customerName: saved?.customer_name || normalizedName,
    reason: saved?.reason || normalizedReason,
    priority: saved?.priority || priority,
    slaResponseWindow: saved?.sla_response_window || sla,
    status: saved?.status || "open",
    orderId: saved?.order_id || null,
    createdAt: saved?.created_at || new Date().toISOString(),
    message: `Ticket ${saved?.ticket_id || ticketId} created (${priority} priority) and saved to database. A human agent will contact ${normalizedName} within ${sla}.`,
  });
}

const VALID_TICKET_STATUSES = ["open", "in_progress", "resolved", "closed"];

function redactPii(value) {
  if (typeof value === "string") {
    return value
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (email) => {
        const [local, domain] = email.split("@");
        return `${local[0] || "*"}***@${domain}`;
      })
      .replace(/\b(?:\d[ -]*?){13,19}\b/g, (digits) => {
        const stripped = digits.replace(/\D/g, "");
        return `****-****-****-${stripped.slice(-4)}`;
      })
      .replace(/\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g, "***-***-****");
  }
  if (Array.isArray(value)) {
    return value.map(redactPii);
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactPii(v);
    }
    return out;
  }
  return value;
}

async function logToolAudit({ toolName, status, durationMs, input, output }) {
  if (!isSupabaseConfigured()) return;
  try {
    const summary = redactPii(String(output || "")).slice(0, 400);
    await supabaseRequest("tool_audit_logs", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: {
        tool_name: String(toolName || "unknown").slice(0, 100),
        status: status === "error" ? "error" : "done",
        duration_ms: Math.max(0, Math.round(durationMs || 0)),
        input: redactPii(input && typeof input === "object" ? input : {}),
        output_summary: summary,
      },
    });
  } catch (err) {
    // Audit write failures must not break customer-facing responses.
    console.error(
      JSON.stringify({
        level: "warn",
        event: "audit_log_failed",
        message: err instanceof Error ? err.message : String(err),
      })
    );
  }
}

async function listOrders(status) {
  const filterStatus =
    typeof status === "string" && status.trim() ? status.trim() : null;

  if (!isSupabaseConfigured()) {
    const all = Object.values(ORDERS);
    return filterStatus
      ? all.filter(
          (order) => order.status.toLowerCase() === filterStatus.toLowerCase()
        )
      : all;
  }

  const query = filterStatus
    ? `orders?status=ilike.${encodeURIComponent(
        filterStatus
      )}&select=order_id,customer_name,status,eta,item,carrier,tracking_number,total_cents,ordered_at&order=ordered_at.desc&limit=50`
    : "orders?select=order_id,customer_name,status,eta,item,carrier,tracking_number,total_cents,ordered_at&order=ordered_at.desc&limit=50";

  const rows = await supabaseRequest(query);
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    orderId: row.order_id,
    customerName: row.customer_name,
    status: row.status,
    eta: row.eta,
    item: row.item,
    carrier: row.carrier,
    trackingNumber: row.tracking_number,
    total: formatCents(row.total_cents),
    orderedAt: row.ordered_at,
  }));
}

async function listTickets() {
  if (!isSupabaseConfigured()) {
    return Array.from(tickets.values()).sort((a, b) =>
      String(b.createdAt).localeCompare(String(a.createdAt))
    );
  }

  const rows = await supabaseRequest(
    "tickets?select=ticket_id,customer_name,reason,priority,sla_response_window,status,order_id,created_at,updated_at&order=created_at.desc&limit=50"
  );

  return (Array.isArray(rows) ? rows : []).map((row) => ({
    ticketId: row.ticket_id,
    customerName: row.customer_name,
    reason: row.reason,
    priority: row.priority,
    slaResponseWindow: row.sla_response_window,
    status: row.status,
    orderId: row.order_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

async function updateTicketStatus(ticketId, status) {
  if (typeof ticketId !== "string" || !ticketId.trim()) {
    const err = new Error("ticketId must be a non-empty string.");
    err.statusCode = 400;
    throw err;
  }
  if (!VALID_TICKET_STATUSES.includes(status)) {
    const err = new Error(
      `status must be one of: ${VALID_TICKET_STATUSES.join(", ")}.`
    );
    err.statusCode = 400;
    throw err;
  }

  const normalizedId = ticketId.trim().toUpperCase();

  if (!isSupabaseConfigured()) {
    const existing = tickets.get(normalizedId);
    if (!existing) {
      const err = new Error(`Ticket "${normalizedId}" not found.`);
      err.statusCode = 404;
      throw err;
    }
    const updated = {
      ...existing,
      status,
      updatedAt: new Date().toISOString(),
    };
    tickets.set(normalizedId, updated);
    return updated;
  }

  const rows = await supabaseRequest(
    `tickets?ticket_id=eq.${encodeURIComponent(normalizedId)}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: { status },
    }
  );

  if (!Array.isArray(rows) || rows.length === 0) {
    const err = new Error(`Ticket "${normalizedId}" not found.`);
    err.statusCode = 404;
    throw err;
  }

  const row = rows[0];
  return {
    ticketId: row.ticket_id,
    customerName: row.customer_name,
    reason: row.reason,
    priority: row.priority,
    slaResponseWindow: row.sla_response_window,
    status: row.status,
    orderId: row.order_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function executeTool(toolName, toolInput) {
  const startedAt = Date.now();
  let result;
  try {
    let output;
    if (toolName === "lookup_order") {
      output = await lookup_order(toolInput?.orderId);
    } else if (toolName === "search_knowledge_base") {
      output = await search_knowledge_base(toolInput?.query);
    } else if (toolName === "escalate_to_human") {
      output = await escalate_to_human(
        toolInput?.reason,
        toolInput?.customerName,
        toolInput?.orderId
      );
    } else {
      result = {
        output: JSON.stringify({ error: `Unknown tool: ${toolName}` }),
        status: "error",
        durationMs: Date.now() - startedAt,
      };
      await logToolAudit({ toolName, input: toolInput, ...result });
      return result;
    }

    result = {
      output,
      status: "done",
      durationMs: Date.now() - startedAt,
    };
    await logToolAudit({ toolName, input: toolInput, ...result });
    return result;
  } catch (err) {
    result = {
      output: JSON.stringify({
        error: err instanceof Error ? err.message : "Tool execution failed.",
      }),
      status: "error",
      durationMs: Date.now() - startedAt,
    };
    await logToolAudit({ toolName, input: toolInput, ...result });
    return result;
  }
}

function toAnthropicTools(definitions = toolDefinitions) {
  return definitions.map((def) => {
    const fn = def?.function || def;
    return {
      name: fn.name,
      description: fn.description,
      input_schema: fn.parameters || { type: "object", properties: {} },
    };
  });
}

const anthropicToolDefinitions = toAnthropicTools(toolDefinitions);

module.exports = {
  ORDERS,
  KNOWLEDGE_BASE,
  tickets,
  toolDefinitions,
  anthropicToolDefinitions,
  toAnthropicTools,
  VALID_TICKET_STATUSES,
  redactPii,
  isSupabaseConfigured,
  buildSupabaseHeaders,
  lookup_order,
  listOrders,
  search_knowledge_base,
  escalate_to_human,
  listTickets,
  updateTicketStatus,
  executeTool,
};
