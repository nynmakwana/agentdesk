import { useState } from "react";
import { ToolCall } from "../types";

export interface TraceTurn {
  id: string;
  prompt: string;
  toolCalls: ToolCall[];
}

interface Props {
  turns: TraceTurn[];
}

function formatOutput(output: string): string {
  try {
    const parsed = JSON.parse(output);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return output;
  }
}

export default function ToolTrace({ turns }: Props) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current));
      }, 1500);
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  };

  if (turns.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full px-6 text-center text-gray-500 gap-3">
        <p className="text-sm font-medium text-gray-700">No tool calls yet</p>
        <p className="text-xs max-w-sm">
          Send a message to inspect live tool invocations and responses from:
        </p>
        <div className="flex flex-wrap justify-center gap-2 text-[11px] font-mono">
          <span className="bg-white border border-gray-200 rounded-md px-2 py-1 text-purple-700">
            lookup_order
          </span>
          <span className="bg-white border border-gray-200 rounded-md px-2 py-1 text-purple-700">
            search_knowledge_base
          </span>
          <span className="bg-white border border-gray-200 rounded-md px-2 py-1 text-purple-700">
            escalate_to_human
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5 p-4">
      {turns.map((turn, turnIndex) => (
        <div key={turn.id} className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
              Turn {turnIndex + 1}
            </span>
            <p className="text-xs text-gray-600 truncate" title={turn.prompt}>
              &ldquo;{turn.prompt}&rdquo;
            </p>
          </div>

          {turn.toolCalls.map((tool) => {
            const formattedOutput = tool.output ? formatOutput(tool.output) : "";
            const badgeClasses =
              tool.status === "running"
                ? "bg-yellow-100 text-yellow-800"
                : tool.status === "done"
                ? "bg-green-100 text-green-800"
                : "bg-red-100 text-red-800";
            const badgeLabel =
              tool.status === "running"
                ? "running"
                : tool.status === "done"
                ? "done"
                : "error";

            return (
              <div
                key={tool.id}
                className="border border-gray-200 rounded-lg p-3 bg-white shadow-sm"
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-bold font-mono text-purple-700 tracking-wide">
                    {tool.toolName}
                  </span>
                  <div className="flex items-center gap-2">
                    {typeof tool.durationMs === "number" && (
                      <span className="text-[11px] text-gray-400">
                        {tool.durationMs} ms
                      </span>
                    )}
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-full font-medium capitalize ${badgeClasses}`}
                    >
                      {badgeLabel}
                    </span>
                  </div>
                </div>

                <div className="mb-2">
                  <p className="text-[11px] font-medium text-gray-500 mb-1">Input</p>
                  <pre className="text-xs bg-gray-50 border border-gray-100 rounded p-2 overflow-x-auto text-gray-700">
                    {JSON.stringify(tool.input, null, 2)}
                  </pre>
                </div>

                {formattedOutput && (
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <p className="text-[11px] font-medium text-gray-500">Output</p>
                      <button
                        type="button"
                        onClick={() => void handleCopy(tool.id, formattedOutput)}
                        className="text-[11px] text-blue-600 hover:text-blue-800"
                        aria-label={`Copy ${tool.toolName} output`}
                      >
                        {copiedId === tool.id ? "Copied" : "Copy"}
                      </button>
                    </div>
                    <pre className="text-xs bg-gray-50 border border-gray-100 rounded p-2 overflow-x-auto text-gray-700 whitespace-pre-wrap break-words">
                      {formattedOutput}
                    </pre>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
