import { useCallback, useEffect, useState } from "react";
import { fetchTickets, updateTicketStatusApi } from "../agent/client";
import { SupportTicket, TicketStatus } from "../types";

interface Props {
  refreshToken: number;
}

const PRIORITY_STYLES: Record<SupportTicket["priority"], string> = {
  high: "bg-red-100 text-red-800",
  normal: "bg-blue-100 text-blue-800",
  low: "bg-gray-100 text-gray-700",
};

const STATUS_OPTIONS: TicketStatus[] = ["open", "in_progress", "resolved", "closed"];

export default function TicketQueue({ refreshToken }: Props) {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [source, setSource] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const loadTickets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchTickets();
      setTickets(result.tickets);
      setSource(result.source);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load tickets.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets, refreshToken]);

  const handleStatusChange = async (ticketId: string, status: TicketStatus) => {
    setUpdatingId(ticketId);
    setError(null);
    try {
      const updated = await updateTicketStatusApi(ticketId, status);
      setTickets((prev) =>
        prev.map((t) => (t.ticketId === ticketId ? updated : t))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update ticket.");
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <p className="text-xs font-medium text-gray-600">
            {tickets.length} escalation ticket{tickets.length === 1 ? "" : "s"}
          </p>
          {source && (
            <span className="text-[11px] font-mono bg-gray-100 text-gray-600 px-2 py-0.5 rounded">
              {source}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void loadTickets()}
          disabled={loading}
          className="text-xs font-medium text-blue-600 hover:text-blue-800 disabled:opacity-50"
        >
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg p-3"
        >
          {error}
        </div>
      )}

      {!loading && tickets.length === 0 && !error && (
        <div className="text-center text-gray-500 text-sm py-10">
          No escalated tickets yet. Escalate a chat to see it appear here.
        </div>
      )}

      {tickets.map((ticket) => (
        <div
          key={ticket.ticketId}
          className="border border-gray-200 rounded-lg p-3 bg-white shadow-sm flex flex-col gap-2"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold font-mono text-gray-800">
                {ticket.ticketId}
              </span>
              <span
                className={`text-[11px] font-medium px-2 py-0.5 rounded-full capitalize ${PRIORITY_STYLES[ticket.priority]}`}
              >
                {ticket.priority}
              </span>
              {ticket.orderId && (
                <span className="text-[11px] font-mono bg-purple-50 text-purple-700 px-2 py-0.5 rounded">
                  {ticket.orderId}
                </span>
              )}
            </div>
            <span className="text-[11px] text-gray-400">
              SLA: {ticket.slaResponseWindow}
            </span>
          </div>

          <p className="text-xs font-semibold text-gray-800">
            {ticket.customerName}
          </p>
          <p className="text-xs text-gray-600">{ticket.reason}</p>

          <div className="flex items-center justify-between gap-2 pt-1 border-t border-gray-100">
            <time
              dateTime={ticket.createdAt}
              className="text-[11px] text-gray-400"
            >
              {new Date(ticket.createdAt).toLocaleString([], {
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </time>

            <label className="flex items-center gap-1.5 text-[11px] text-gray-500">
              <span>Status:</span>
              <select
                value={ticket.status}
                disabled={updatingId === ticket.ticketId}
                aria-label={`Status for ${ticket.ticketId}`}
                onChange={(e) =>
                  void handleStatusChange(
                    ticket.ticketId,
                    e.target.value as TicketStatus
                  )
                }
                className="text-xs border border-gray-200 rounded px-2 py-0.5 bg-white text-gray-700 outline-none focus:border-blue-500"
              >
                {STATUS_OPTIONS.map((status) => (
                  <option key={status} value={status}>
                    {status.replace("_", " ")}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      ))}
    </div>
  );
}
