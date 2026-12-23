"use strict";

const {
  buildSchema,
  parse,
  validate,
  execute,
  specifiedRules,
  NoSchemaIntrospectionCustomRule,
  Kind,
} = require("graphql");
const {
  lookup_order,
  listOrders,
  listTickets,
  search_knowledge_base,
} = require("./tools");

const MAX_QUERY_LENGTH = 2000;
const MAX_QUERY_DEPTH = 4;

const schema = buildSchema(`
  type Order {
    orderId: ID!
    customerName: String
    status: String!
    eta: String!
    item: String!
    carrier: String!
    trackingNumber: String!
    total: String!
    orderedAt: String!
  }

  type Ticket {
    ticketId: ID!
    customerName: String!
    reason: String!
    priority: String!
    slaResponseWindow: String!
    status: String!
    orderId: ID
    createdAt: String!
    updatedAt: String
  }

  type KBArticle {
    id: ID!
    title: String!
    content: String!
    sourceUrl: String!
    relevanceScore: Float
  }

  type Query {
    order(orderId: ID!): Order
    orders(status: String): [Order!]!
    tickets(status: String): [Ticket!]!
    kbArticles(query: String!): [KBArticle!]!
  }
`);

function getMaxDepth(node, depth = 0) {
  if (!node || !node.selectionSet || !Array.isArray(node.selectionSet.selections)) {
    return depth;
  }
  let max = depth;
  for (const selection of node.selectionSet.selections) {
    if (selection.kind === Kind.FIELD || selection.kind === Kind.INLINE_FRAGMENT) {
      const childDepth = getMaxDepth(selection, depth + 1);
      if (childDepth > max) max = childDepth;
    }
  }
  return max;
}

const rootValue = {
  order: async ({ orderId }) => {
    const raw = await lookup_order(String(orderId || ""));
    const parsed = JSON.parse(raw);
    if (!parsed.found) return null;
    return {
      orderId: parsed.orderId,
      customerName: parsed.customerName ?? null,
      status: parsed.status,
      eta: parsed.eta,
      item: parsed.item,
      carrier: parsed.carrier,
      trackingNumber: parsed.trackingNumber,
      total: parsed.total,
      orderedAt: parsed.orderedAt,
    };
  },

  orders: async ({ status }) => {
    return listOrders(status);
  },

  tickets: async ({ status }) => {
    const all = await listTickets();
    if (typeof status === "string" && status.trim()) {
      const target = status.trim().toLowerCase();
      return all.filter((t) => String(t.status || "").toLowerCase() === target);
    }
    return all;
  },

  kbArticles: async ({ query }) => {
    const raw = await search_knowledge_base(String(query || ""));
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed.results) ? parsed.results : [];
  },
};

async function handleGraphQLRequest(payload) {
  if (!payload || typeof payload !== "object") {
    return {
      statusCode: 400,
      body: { errors: [{ message: "Request body must be a valid JSON object." }] },
    };
  }

  const { query, variables, operationName } = payload;

  if (typeof query !== "string" || !query.trim()) {
    return {
      statusCode: 400,
      body: { errors: [{ message: "Field 'query' must be a non-empty string." }] },
    };
  }

  if (query.length > MAX_QUERY_LENGTH) {
    return {
      statusCode: 400,
      body: {
        errors: [
          { message: `GraphQL query exceeds maximum length of ${MAX_QUERY_LENGTH} characters.` },
        ],
      },
    };
  }

  if (variables !== undefined && (variables === null || typeof variables !== "object" || Array.isArray(variables))) {
    return {
      statusCode: 400,
      body: { errors: [{ message: "Field 'variables' must be a JSON object." }] },
    };
  }

  let document;
  try {
    document = parse(query);
  } catch (err) {
    return {
      statusCode: 400,
      body: {
        errors: [{ message: err instanceof Error ? err.message : "Invalid GraphQL syntax." }],
      },
    };
  }

  for (const definition of document.definitions) {
    if (definition.kind === Kind.OPERATION_DEFINITION) {
      if (definition.operation !== "query") {
        return {
          statusCode: 400,
          body: {
            errors: [{ message: `Operation "${definition.operation}" is not allowed; this endpoint is read-only.` }],
          },
        };
      }
      if (getMaxDepth(definition) > MAX_QUERY_DEPTH) {
        return {
          statusCode: 400,
          body: {
            errors: [{ message: `Query depth exceeds maximum allowed depth of ${MAX_QUERY_DEPTH}.` }],
          },
        };
      }
    }
  }

  const validationErrors = validate(schema, document, [
    ...specifiedRules,
    NoSchemaIntrospectionCustomRule,
  ]);
  if (validationErrors.length > 0) {
    return {
      statusCode: 400,
      body: {
        errors: validationErrors.map((err) => ({ message: err.message })),
      },
    };
  }

  const result = await execute({
    schema,
    document,
    rootValue,
    variableValues: variables,
    operationName: typeof operationName === "string" ? operationName : undefined,
  });

  return {
    statusCode: 200,
    body: result,
  };
}

module.exports = {
  schema,
  MAX_QUERY_LENGTH,
  MAX_QUERY_DEPTH,
  handleGraphQLRequest,
};
