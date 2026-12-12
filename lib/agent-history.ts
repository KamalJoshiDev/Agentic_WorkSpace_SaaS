import type { UIMessage } from "ai";

// The chat history stored per workspace (see AgentMessage in schema.prisma), trimmed so it stays
// valid to send back to the model after a reload.

// Messages loaded into a chat. Every request re-sends the whole history to Gemini, so old
// turns are left behind to keep prompts (and cost) bounded.
export const HISTORY_LIMIT = 40;

type Part = { type: string; state?: string };

// Tool calls that never finished (the user hit stop, the tab closed) have no result, and a
// history with a dangling tool call is rejected by the model, so those parts are dropped.
// Reasoning is dropped too: it's long, and only useful live.
export function cleanParts(parts: unknown[]): unknown[] {
  return parts.filter((part) => {
    const { type, state } = part as Part;
    if (type === "reasoning") return false;
    if (type.startsWith("tool-") || type === "dynamic-tool") return state === "output-available" || state === "output-error";
    return true;
  });
}

// Stored rows become chat messages. If the window cut a turn in half, start at the next user
// message instead, so the history never opens with an orphaned assistant reply.
export function toChatMessages(rows: { messageId: string; role: string; parts: unknown }[]): UIMessage[] {
  const messages = rows.map((row) => ({
    id: row.messageId,
    role: row.role as UIMessage["role"],
    parts: row.parts as UIMessage["parts"],
  }));
  const firstUser = messages.findIndex((m) => m.role === "user");
  return firstUser === -1 ? [] : messages.slice(firstUser);
}
