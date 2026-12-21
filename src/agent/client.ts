import {
  AgentResponse,
  ConversationMessage,
  SupportTicket,
  TicketStatus,
} from "../types";

const DEFAULT_TIMEOUT_MS = 20000;

function getApiBase(): string {
  const configuredBase = import.meta.env.VITE_API_URL?.trim();
  if (!configuredBase) {
    return "/api";
  }
  const normalized = configuredBase.replace(/\/+$/, "");
  return normalized.endsWith("/chat") ? normalized.slice(0, -5) : normalized;
}

function getChatEndpoint(): string {
  return `${getApiBase()}/chat`;
}

export interface SendChatOptions {
  message: string;
  history: ConversationMessage[];
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function sendChatMessage({
  message,
  history,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal,
}: SendChatOptions): Promise<AgentResponse> {
  const controller = new AbortController();
  let didTimeout = false;

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer = window.setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(getChatEndpoint(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message,
        history,
      }),
      signal: controller.signal,
    });

    let data: unknown = null;
    try {
      data = await response.json();
    } catch {
      // Non-JSON error body handled below
    }

    if (!response.ok) {
      const apiError =
        data &&
        typeof data === "object" &&
        "error" in data &&
        typeof (data as { error: unknown }).error === "string"
          ? (data as { error: string }).error
          : `Request failed with status ${response.status}.`;
      throw new Error(apiError);
    }

    if (
      !data ||
      typeof data !== "object" ||
      typeof (data as AgentResponse).message !== "string"
    ) {
      throw new Error("Received an invalid response from the support agent API.");
    }

    const parsed = data as AgentResponse;
    return {
      message: parsed.message,
      toolCalls: Array.isArray(parsed.toolCalls) ? parsed.toolCalls : [],
      usage: parsed.usage,
      model: parsed.model,
      latencyMs: parsed.latencyMs,
      maxIterationsReached: parsed.maxIterationsReached,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      if (didTimeout) {
        throw new Error("Request timed out. Please try again.");
      }
      throw new Error("Request was cancelled.");
    }
    throw err instanceof Error ? err : new Error("Something went wrong.");
  } finally {
    window.clearTimeout(timer);
    if (signal) {
      signal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export async function fetchTickets(): Promise<{
  source: string;
  tickets: SupportTicket[];
}> {
  const response = await fetch(`${getApiBase()}/tickets`);
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error || `Failed to load tickets (${response.status}).`);
  }
  return {
    source: data?.source || "unknown",
    tickets: Array.isArray(data?.tickets) ? data.tickets : [],
  };
}

export async function updateTicketStatusApi(
  ticketId: string,
  status: TicketStatus
): Promise<SupportTicket> {
  const response = await fetch(
    `${getApiBase()}/tickets/${encodeURIComponent(ticketId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    }
  );
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ticket) {
    throw new Error(data?.error || `Failed to update ticket (${response.status}).`);
  }
  return data.ticket as SupportTicket;
}
