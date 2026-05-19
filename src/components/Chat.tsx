import { useState, useRef, useEffect } from "react";
import { Message, ToolCall } from "../types";
import { runAgent } from "../agent/groqAgent";
import { v4 as uuidv4 } from "uuid";
import ToolTrace from "./ToolTrace";

const SUGGESTED_QUESTIONS = [
  "Where is my order ORD-001?",
  "What is your return policy?",
  "I am very frustrated and need help, my name is John",
];

export default function Chat() {
  const [messages, setMessages] = useState<Message[]>([
    {
      id: uuidv4(),
      role: "assistant",
      content: "Hi! I'm the Apex Retail AI agent. I can help you track orders, answer questions about returns, shipping, and more. How can I help you today?",
      timestamp: new Date(),
    },
  ]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [toolCalls, setToolCalls] = useState<ToolCall[]>([]);
  const [totalToolCalls, setTotalToolCalls] = useState(0);
  const [lastError, setLastError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const sendMessage = async (text: string) => {
    if (!text.trim() || isLoading) return;

    const userMessage: Message = {
      id: uuidv4(),
      role: "user",
      content: text.trim(),
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setIsLoading(true);
    setToolCalls([]);
    setLastError(null);

    try {
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Request timed out. Please try again.")), 15000)
      );

      const response = await Promise.race([
        runAgent(text.trim(), (toolCall: ToolCall) => {
          setToolCalls((prev) => {
            const exists = prev.find((t) => t.id === toolCall.id);
            if (exists) return prev.map((t) => (t.id === toolCall.id ? toolCall : t));
            return [...prev, toolCall];
          });
          if (toolCall.status === "done") {
            setTotalToolCalls((prev) => prev + 1);
          }
        }),
        timeout,
      ]);

      const assistantMessage: Message = {
        id: uuidv4(),
        role: "assistant",
        content: response.message,
        timestamp: new Date(),
      };

      setMessages((prev) => [...prev, assistantMessage]);
    } catch (e) {
      const errorMsg = e instanceof Error ? e.message : "Something went wrong.";
      setLastError(errorMsg);
      console.error("Agent error:", e);
    } finally {
      setIsLoading(false);
    }
  };

  const handleRetry = () => {
    const lastUserMessage = [...messages].reverse().find((m) => m.role === "user");
    if (lastUserMessage) sendMessage(lastUserMessage.content);
  };

  return (
    <div className="flex h-screen bg-gray-50">
      {/* Left — Chat */}
      <div className="flex flex-col w-1/2 border-r border-gray-200">

        {/* Header */}
        <div className="bg-white border-b border-gray-200 px-6 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 bg-blue-600 rounded-full flex items-center justify-center text-white font-bold text-sm">
                AR
              </div>
              <div>
                <p className="font-semibold text-gray-800">Apex Retail Support</p>
                <p className="text-xs text-green-500">● AI Agent Online</p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-xs text-gray-400">Powered by</p>
              <p className="text-xs font-semibold text-purple-600">Groq + Llama 3.3</p>
            </div>
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-6 py-4 flex flex-col gap-4">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === "user" ? "items-end" : "items-start"}`}
            >
              <div
                className={`max-w-xs lg:max-w-md px-4 py-2 rounded-2xl text-sm ${
                  msg.role === "user"
                    ? "bg-blue-600 text-white rounded-br-sm"
                    : "bg-white text-gray-800 border border-gray-200 rounded-bl-sm shadow-sm"
                }`}
              >
                {msg.content}
              </div>
              <p className="text-xs text-gray-400 mt-1 px-1">
                {msg.timestamp.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </p>
            </div>
          ))}

          {/* Suggested questions — show only at start */}
          {messages.length === 1 && !isLoading && (
            <div className="flex flex-col gap-2 mt-2">
              <p className="text-xs text-gray-400">Try asking:</p>
              {SUGGESTED_QUESTIONS.map((q) => (
                <button
                  key={q}
                  onClick={() => sendMessage(q)}
                  className="text-left text-sm px-4 py-2 rounded-xl border border-blue-200 text-blue-600 bg-blue-50 hover:bg-blue-100 transition"
                >
                  {q}
                </button>
              ))}
            </div>
          )}

          {/* Loading indicator */}
          {isLoading && (
            <div className="flex justify-start">
              <div className="bg-white border border-gray-200 rounded-2xl rounded-bl-sm px-4 py-2 shadow-sm">
                <div className="flex gap-1 items-center h-5">
                  <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: "0ms" }} />
                  <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: "150ms" }} />
                  <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: "300ms" }} />
                </div>
              </div>
            </div>
          )}

          {/* Error with retry */}
          {lastError && (
            <div className="flex flex-col items-start gap-2">
              <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-2 rounded-2xl rounded-bl-sm">
                ⚠️ {lastError}
              </div>
              <button
                onClick={handleRetry}
                className="text-xs text-blue-600 underline px-1 hover:text-blue-800"
              >
                Retry last message
              </button>
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {/* Input */}
        <div className="bg-white border-t border-gray-200 px-6 py-4">
          <div className="flex gap-3">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && sendMessage(input)}
              placeholder="Ask about your order, returns, shipping..."
              className="flex-1 border border-gray-200 rounded-full px-4 py-2 text-sm outline-none focus:border-blue-400"
              disabled={isLoading}
            />
            <button
              onClick={() => sendMessage(input)}
              disabled={isLoading || !input.trim()}
              className="bg-blue-600 text-white px-5 py-2 rounded-full text-sm font-medium disabled:opacity-50 hover:bg-blue-700 transition"
            >
              Send
            </button>
          </div>
        </div>
      </div>

      {/* Right — Tool Trace */}
      <div className="flex flex-col w-1/2">
        <div className="bg-white border-b border-gray-200 px-6 py-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-semibold text-gray-800">🔍 Agent Reasoning Trace</p>
              <p className="text-xs text-gray-400">Live tool calls happening behind the scenes</p>
            </div>
            {totalToolCalls > 0 && (
              <div className="bg-purple-100 text-purple-700 text-xs font-semibold px-3 py-1 rounded-full">
                {totalToolCalls} tool call{totalToolCalls > 1 ? "s" : ""} made
              </div>
            )}
          </div>
        </div>
        <div className="flex-1 overflow-y-auto bg-gray-50">
          <ToolTrace toolCalls={toolCalls} />
        </div>
      </div>
    </div>
  );
}