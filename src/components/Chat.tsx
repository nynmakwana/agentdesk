import { useState, useRef, useEffect, KeyboardEvent } from "react";
import {
  ConversationMessage,
  Message,
  StreamEvent,
  TokenUsage,
  ToolCall,
} from "../types";
import {
  sendChatMessage,
  sendChatMessageStream,
  StreamUnavailableError,
} from "../agent/client";
import ToolTrace, { TraceTurn } from "./ToolTrace";
import TicketQueue from "./TicketQueue";
import MessageContent from "./MessageContent";

const SUGGESTED_QUESTIONS = [
  "Where is my order ORD-001?",
  "My item arrived broken — can I get a refund or replacement?",
  "I am very frustrated and need help with ORD-004, my name is John",
];

function createId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function createWelcomeMessage(): Message {
  return {
    id: createId(),
    role: "assistant",
    content:
      "Hi! I'm the NAYAN's Project Retail AI support agent. I can track orders (try ORD-001 through ORD-020), search store policies, and escalate complex issues to a human specialist. How can I help you today?",
    timestamp: new Date(),
  };
}

export default function Chat() {
  const [messages, setMessages] = useState<Message[]>(() => [createWelcomeMessage()]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [hasStreamedToken, setHasStreamedToken] = useState(false);
  const [traceTurns, setTraceTurns] = useState<TraceTurn[]>([]);
  const [lastError, setLastError] = useState<string | null>(null);
  const [failedRequest, setFailedRequest] = useState<{
    prompt: string;
    history: ConversationMessage[];
  } | null>(null);
  const [totalUsage, setTotalUsage] = useState<TokenUsage>({
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  });
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const [activeModel, setActiveModel] = useState<string>("openai/gpt-oss-120b");
  const [rightTab, setRightTab] = useState<"trace" | "tickets">("trace");
  const [ticketRefreshToken, setTicketRefreshToken] = useState(0);

  const bottomRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading, lastError]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const totalToolCalls = traceTurns.reduce((sum, turn) => sum + turn.toolCalls.length, 0);

  const executeChatTurn = async (
    trimmed: string,
    history: ConversationMessage[],
    appendUserBubble: boolean
  ) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (appendUserBubble) {
      const userMessage: Message = {
        id: createId(),
        role: "user",
        content: trimmed,
        timestamp: new Date(),
      };
      setMessages((prev) => [...prev, userMessage]);
      setInput("");
    }

    setIsLoading(true);
    setHasStreamedToken(false);
    setLastError(null);
    setFailedRequest(null);

    const turnId = createId();
    const assistantId = createId();
    let assistantBubbleAdded = false;
    let traceTurnAdded = false;

    const ensureTraceTurn = () => {
      if (traceTurnAdded) return;
      traceTurnAdded = true;
      setTraceTurns((prev) => [
        ...prev,
        { id: turnId, prompt: trimmed, toolCalls: [] },
      ]);
    };

    const handleStreamEvent = (event: StreamEvent) => {
      if (event.type === "tool_start") {
        ensureTraceTurn();
        const runningCall: ToolCall = {
          id: event.id,
          turnId,
          toolName: event.toolName,
          input: event.input,
          output: "",
          status: "running",
        };
        setTraceTurns((prev) =>
          prev.map((turn) =>
            turn.id === turnId
              ? {
                  ...turn,
                  toolCalls: turn.toolCalls.some((tc) => tc.id === event.id)
                    ? turn.toolCalls.map((tc) =>
                        tc.id === event.id ? runningCall : tc
                      )
                    : [...turn.toolCalls, runningCall],
                }
              : turn
          )
        );
      } else if (event.type === "tool_done") {
        ensureTraceTurn();
        setTraceTurns((prev) =>
          prev.map((turn) =>
            turn.id === turnId
              ? {
                  ...turn,
                  toolCalls: turn.toolCalls.some((tc) => tc.id === event.id)
                    ? turn.toolCalls.map((tc) =>
                        tc.id === event.id
                          ? {
                              ...tc,
                              output: event.output,
                              status: event.status,
                              durationMs: event.durationMs,
                            }
                          : tc
                      )
                    : [
                        ...turn.toolCalls,
                        {
                          id: event.id,
                          turnId,
                          toolName: event.toolName,
                          input: {},
                          output: event.output,
                          status: event.status,
                          durationMs: event.durationMs,
                        },
                      ],
                }
              : turn
          )
        );
        if (event.toolName === "escalate_to_human" && event.status === "done") {
          setTicketRefreshToken((n) => n + 1);
        }
      } else if (event.type === "token" && event.delta) {
        setHasStreamedToken(true);
        if (!assistantBubbleAdded) {
          assistantBubbleAdded = true;
          setMessages((prev) => [
            ...prev,
            {
              id: assistantId,
              role: "assistant",
              content: event.delta,
              timestamp: new Date(),
            },
          ]);
        } else {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, content: m.content + event.delta }
                : m
            )
          );
        }
      }
    };

    try {
      let response;
      let usedStream = false;

      try {
        response = await sendChatMessageStream({
          message: trimmed,
          history,
          signal: controller.signal,
          onEvent: handleStreamEvent,
        });
        usedStream = true;
      } catch (streamErr) {
        if (!(streamErr instanceof StreamUnavailableError)) {
          throw streamErr;
        }
        // Seamless fallback to buffered POST /chat when streaming isn't available.
        response = await sendChatMessage({
          message: trimmed,
          history,
          signal: controller.signal,
        });
      }

      if (assistantBubbleAdded) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, content: response.message } : m
          )
        );
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: assistantId,
            role: "assistant",
            content: response.message,
            timestamp: new Date(),
          },
        ]);
      }

      if (response.toolCalls.length > 0 && (!usedStream || !traceTurnAdded)) {
        const enrichedCalls: ToolCall[] = response.toolCalls.map((call) => ({
          ...call,
          turnId,
        }));
        setTraceTurns((prev) => [
          ...prev,
          { id: turnId, prompt: trimmed, toolCalls: enrichedCalls },
        ]);
        if (response.toolCalls.some((c) => c.toolName === "escalate_to_human")) {
          setTicketRefreshToken((n) => n + 1);
        }
      }

      if (response.usage) {
        setTotalUsage((prev) => ({
          promptTokens: prev.promptTokens + response.usage!.promptTokens,
          completionTokens: prev.completionTokens + response.usage!.completionTokens,
          totalTokens: prev.totalTokens + response.usage!.totalTokens,
        }));
      }

      if (typeof response.latencyMs === "number") {
        setLastLatencyMs(response.latencyMs);
      }

      if (response.model) {
        setActiveModel(response.model);
      }
    } catch (err) {
      if (assistantBubbleAdded) {
        setMessages((prev) => prev.filter((m) => m.id !== assistantId));
      }
      if (controller.signal.aborted && err instanceof Error && err.message === "Request was cancelled.") {
        return;
      }
      const message = err instanceof Error ? err.message : "Something went wrong.";
      setLastError(message);
      setFailedRequest({ prompt: trimmed, history });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setIsLoading(false);
        setHasStreamedToken(false);
      }
    }
  };

  const handleSend = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isLoading) return;

    // Exclude the initial static welcome greeting from model history.
    const history: ConversationMessage[] = messages.slice(1).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    void executeChatTurn(trimmed, history, true);
  };

  const handleRetry = () => {
    if (!failedRequest || isLoading) return;
    void executeChatTurn(failedRequest.prompt, failedRequest.history, false);
  };

  const handleNewChat = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setMessages([createWelcomeMessage()]);
    setInput("");
    setIsLoading(false);
    setHasStreamedToken(false);
    setTraceTurns([]);
    setLastError(null);
    setFailedRequest(null);
    setTotalUsage({ promptTokens: 0, completionTokens: 0, totalTokens: 0 });
    setLastLatencyMs(null);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSend(input);
    }
  };

  return (
    <div className="flex flex-col md:flex-row h-screen bg-gray-50">
      {/* Left — Chat Panel */}
      <section
        aria-label="Customer support chat"
        className="flex flex-col w-full md:w-1/2 h-1/2 md:h-full border-b md:border-b-0 md:border-r border-gray-200"
      >
        {/* Header */}
        <header className="bg-white border-b border-gray-200 px-6 py-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                aria-hidden="true"
                className="w-9 h-9 shrink-0 bg-blue-600 rounded-full flex items-center justify-center text-white font-bold text-sm"
              >
                NP
              </div>
              <div className="min-w-0">
                <h1 className="font-semibold text-gray-800 truncate">
                  NAYAN&apos;s Project Retail Support
                </h1>
                <p className="text-xs text-green-600 flex items-center gap-1">
                  <span aria-hidden="true">●</span>
                  <span>AI Agent Online</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <div className="text-right hidden lg:block">
                <p className="text-[11px] text-gray-400 leading-tight">Powered by Groq</p>
                <p className="text-xs font-semibold text-purple-600 leading-tight">
                  {activeModel}
                </p>
              </div>
              <button
                type="button"
                onClick={handleNewChat}
                className="text-xs font-medium text-gray-600 border border-gray-200 rounded-lg px-3 py-1.5 hover:bg-gray-50 hover:text-gray-900 transition"
                aria-label="Start a new conversation"
              >
                New Chat
              </button>
            </div>
          </div>
        </header>

        {/* Messages */}
        <div
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          className="flex-1 overflow-y-auto px-6 py-4 flex flex-col gap-4"
        >
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${
                msg.role === "user" ? "items-end" : "items-start"
              }`}
            >
              <div
                className={`max-w-[85%] lg:max-w-md px-4 py-2.5 rounded-2xl text-sm whitespace-pre-wrap break-words ${
                  msg.role === "user"
                    ? "bg-blue-600 text-white rounded-br-sm"
                    : "bg-white text-gray-800 border border-gray-200 rounded-bl-sm shadow-sm"
                }`}
              >
                {msg.role === "assistant" ? (
                  <MessageContent content={msg.content} />
                ) : (
                  msg.content
                )}
              </div>
              <time
                dateTime={msg.timestamp.toISOString()}
                className="text-[11px] text-gray-400 mt-1 px-1"
              >
                {msg.timestamp.toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </time>
            </div>
          ))}

          {/* Suggested questions — shown before first user message */}
          {messages.length === 1 && !isLoading && (
            <div className="flex flex-col gap-2 mt-2">
              <p className="text-xs text-gray-500">Try asking:</p>
              {SUGGESTED_QUESTIONS.map((question) => (
                <button
                  key={question}
                  type="button"
                  onClick={() => handleSend(question)}
                  className="text-left text-sm px-4 py-2 rounded-xl border border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100 transition"
                >
                  {question}
                </button>
              ))}
            </div>
          )}

          {/* Loading indicator (hidden once streamed tokens start rendering) */}
          {isLoading && !hasStreamedToken && (
            <div className="flex justify-start" role="status" aria-label="Agent is thinking">
              <div className="bg-white border border-gray-200 rounded-2xl rounded-bl-sm px-4 py-2.5 shadow-sm">
                <div className="flex gap-1 items-center h-4">
                  <span
                    className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"
                    style={{ animationDelay: "0ms" }}
                  />
                  <span
                    className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"
                    style={{ animationDelay: "150ms" }}
                  />
                  <span
                    className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"
                    style={{ animationDelay: "300ms" }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Error banner with clean non-duplicating retry */}
          {lastError && (
            <div role="alert" className="flex flex-col items-start gap-2">
              <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-2.5 rounded-2xl rounded-bl-sm">
                {lastError}
              </div>
              {failedRequest && (
                <button
                  type="button"
                  onClick={handleRetry}
                  className="text-xs font-medium text-blue-600 underline px-1 hover:text-blue-800"
                >
                  Retry last message
                </button>
              )}
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {/* Input */}
        <div className="bg-white border-t border-gray-200 px-6 py-4">
          <div className="flex gap-3">
            <label htmlFor="chat-input" className="sr-only">
              Message NAYAN&apos;s Project Retail support
            </label>
            <input
              id="chat-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask about orders, returns, shipping..."
              maxLength={2000}
              className="flex-1 border border-gray-200 rounded-full px-4 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              disabled={isLoading}
            />
            <button
              type="button"
              onClick={() => handleSend(input)}
              disabled={isLoading || !input.trim()}
              className="bg-blue-600 text-white px-5 py-2 rounded-full text-sm font-medium disabled:opacity-50 hover:bg-blue-700 transition"
            >
              Send
            </button>
          </div>
        </div>
      </section>

      {/* Right — Agent Trace & Human Escalation Queue */}
      <aside
        aria-label="Agent reasoning trace and support queue"
        className="flex flex-col w-full md:w-1/2 h-1/2 md:h-full"
      >
        <div className="bg-white border-b border-gray-200 px-6 py-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1 bg-gray-100 p-1 rounded-lg" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === "trace"}
                onClick={() => setRightTab("trace")}
                className={`text-xs font-semibold px-3 py-1.5 rounded-md transition ${
                  rightTab === "trace"
                    ? "bg-white text-gray-900 shadow-sm"
                    : "text-gray-500 hover:text-gray-800"
                }`}
              >
                Agent Trace
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === "tickets"}
                onClick={() => setRightTab("tickets")}
                className={`text-xs font-semibold px-3 py-1.5 rounded-md transition ${
                  rightTab === "tickets"
                    ? "bg-white text-gray-900 shadow-sm"
                    : "text-gray-500 hover:text-gray-800"
                }`}
              >
                Support Queue
              </button>
            </div>
            <div className="flex items-center gap-2">
              {lastLatencyMs !== null && (
                <span className="bg-gray-100 text-gray-700 text-xs font-medium px-2.5 py-1 rounded-full">
                  {lastLatencyMs} ms
                </span>
              )}
              {totalUsage.totalTokens > 0 && (
                <span className="bg-blue-50 text-blue-700 text-xs font-medium px-2.5 py-1 rounded-full">
                  {totalUsage.totalTokens} tokens
                </span>
              )}
              {totalToolCalls > 0 && (
                <span className="bg-purple-100 text-purple-700 text-xs font-semibold px-2.5 py-1 rounded-full">
                  {totalToolCalls} tool call{totalToolCalls === 1 ? "" : "s"}
                </span>
              )}
            </div>
          </div>
          <p className="text-xs text-gray-500 mt-2">
            {rightTab === "trace"
              ? "Inspect tool calls, latency, and outputs across every turn"
              : "Live human-in-the-loop escalation queue backed by Supabase"}
          </p>
        </div>
        <div className="flex-1 overflow-y-auto bg-gray-50">
          {rightTab === "trace" ? (
            <ToolTrace turns={traceTurns} />
          ) : (
            <TicketQueue refreshToken={ticketRefreshToken} />
          )}
        </div>
      </aside>
    </div>
  );
}
