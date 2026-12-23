import {
  AgentResponse,
  ConversationMessage,
  StreamEvent,
  SupportTicket,
  TicketStatus,
} from "../types";

const DEFAULT_TIMEOUT_MS = 20000;

export class StreamUnavailableError extends Error {
  constructor(message = "Streaming endpoint is unavailable.") {
    super(message);
    this.name = "StreamUnavailableError";
  }
}

function getApiBase(): string {
  const configuredBase = import.meta.env.VITE_API_URL?.trim();
  if (!configuredBase) {
    return "/api";
  }
  const normalized = configuredBase.replace(/\/+$/, "");
  return normalized.endsWith("/chat") ? normalized.slice(0, -5) : normalized;
}

function getStreamEndpoint(): string | null {
  const configuredStream = import.meta.env.VITE_STREAM_URL?.trim();
  if (configuredStream) {
    return configuredStream.replace(/\/+$/, "");
  }
  // In local dev (no VITE_API_URL), use Vite's streaming /api/chat/stream middleware.
  if (!import.meta.env.VITE_API_URL?.trim()) {
    return "/api/chat/stream";
  }
  return null;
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

export interface SendChatStreamOptions extends SendChatOptions {
  onEvent: (event: StreamEvent) => void;
}

export async function sendChatMessageStream({
  message,
  history,
  onEvent,
  timeoutMs = 60000,
  signal,
}: SendChatStreamOptions): Promise<AgentResponse> {
  const endpoint = getStreamEndpoint();
  if (!endpoint) {
    throw new StreamUnavailableError("VITE_STREAM_URL is not configured.");
  }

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
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({ message, history }),
      signal: controller.signal,
    });

    if (response.status === 404 || response.status === 405) {
      throw new StreamUnavailableError(
        `Streaming endpoint returned ${response.status}.`
      );
    }

    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(
        data?.error || `Request failed with status ${response.status}.`
      );
    }

    if (!response.body) {
      throw new StreamUnavailableError("Streaming response body is empty.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalResponse: AgentResponse | null = null;
    let streamError: string | null = null;

    const processBlock = (rawBlock: string) => {
      const lines = rawBlock.split(/\r?\n/);
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const jsonText = line.slice(5).trim();
        if (!jsonText) continue;

        let parsed: StreamEvent;
        try {
          parsed = JSON.parse(jsonText) as StreamEvent;
        } catch {
          continue;
        }

        if (parsed.type === "error") {
          streamError = parsed.error || "Streaming error occurred.";
          onEvent(parsed);
          return;
        }

        if (parsed.type === "done") {
          finalResponse = {
            message: parsed.message,
            toolCalls: Array.isArray(parsed.toolCalls) ? parsed.toolCalls : [],
            usage: parsed.usage,
            provider: parsed.provider,
            model: parsed.model,
            latencyMs: parsed.latencyMs,
            maxIterationsReached: parsed.maxIterationsReached,
          };
        }

        onEvent(parsed);
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let separatorIndex = buffer.indexOf("\n\n");
      while (separatorIndex !== -1) {
        const block = buffer.slice(0, separatorIndex);
        buffer = buffer.slice(separatorIndex + 2);
        processBlock(block);
        if (streamError) {
          throw new Error(streamError);
        }
        separatorIndex = buffer.indexOf("\n\n");
      }
    }

    if (buffer.trim()) {
      processBlock(buffer);
      if (streamError) {
        throw new Error(streamError);
      }
    }

    if (!finalResponse) {
      throw new Error("Stream ended before returning a complete response.");
    }

    return finalResponse;
  } catch (err) {
    if (err instanceof StreamUnavailableError) {
      throw err;
    }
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
