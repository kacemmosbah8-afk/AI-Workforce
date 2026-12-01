export type ConversationHistoryRow = {
  id?: string;
  direction: "inbound" | "outbound";
  sender_type: "contact" | "agent" | "human" | string;
  content: string;
};

export type ChatMessage = { role: "user" | "assistant"; content: string };

export function buildConversationHistory(
  rows: ConversationHistoryRow[],
  inboundMessageId: string | undefined,
  fallbackMessage: string,
  limit = 12,
): ChatMessage[] {
  const mapped = rows
    .filter((row) => typeof row.content === "string" && row.content.trim())
    .map((row) => ({
      id: row.id,
      role: row.direction === "inbound" && row.sender_type === "contact" ? "user" as const : "assistant" as const,
      content: row.content.trim().slice(0, 4000),
    }))
    .filter((row) => row.role === "user" || row.role === "assistant");

  const recent = mapped.slice(-Math.max(1, Math.min(limit, 20)));
  if (inboundMessageId && recent.some((row) => row.id === inboundMessageId)) {
    return recent.map(({ role, content }) => ({ role, content }));
  }
  if (!recent.length || recent[recent.length - 1].role !== "user" ||
      recent[recent.length - 1].content !== fallbackMessage.trim()) {
    recent.push({ id: undefined, role: "user", content: fallbackMessage.trim().slice(0, 4000) });
  }
  return recent.slice(-Math.max(1, Math.min(limit, 20))).map(({ role, content }) => ({ role, content }));
}
