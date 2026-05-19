import { ToolCall } from "../types";

interface Props {
  toolCalls: ToolCall[];
}

export default function ToolTrace({ toolCalls }: Props) {
  if (toolCalls.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-gray-400 text-sm">
        Tool calls will appear here...
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 p-4 overflow-y-auto">
      {toolCalls.map((tool) => (
        <div
          key={tool.id}
          className="border border-gray-200 rounded-lg p-3 bg-white shadow-sm"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-purple-600 uppercase tracking-wide">
              {tool.toolName}
            </span>
            <span
              className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                tool.status === "running"
                  ? "bg-yellow-100 text-yellow-700"
                  : tool.status === "done"
                  ? "bg-green-100 text-green-700"
                  : "bg-red-100 text-red-700"
              }`}
            >
              {tool.status === "running" ? "⏳ running" : tool.status === "done" ? "✅ done" : "❌ error"}
            </span>
          </div>

          <div className="mb-2">
            <p className="text-xs text-gray-500 mb-1">Input</p>
            <pre className="text-xs bg-gray-50 rounded p-2 overflow-x-auto text-gray-700">
              {JSON.stringify(tool.input, null, 2)}
            </pre>
          </div>

          {tool.output && (
            <div>
              <p className="text-xs text-gray-500 mb-1">Output</p>
              <pre className="text-xs bg-gray-50 rounded p-2 overflow-x-auto text-gray-700">
                {tool.output}
              </pre>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}