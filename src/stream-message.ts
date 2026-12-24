export type StreamDisplayMessage = {
  id?: string;
  role: "user" | "assistant";
  content: string;
};

/**
 * Replace the one assistant bubble owned by this turn. Streaming deltas must
 * update a stable message ID rather than relying on the last array item or on
 * timing-sensitive text comparisons.
 */
export function upsertStreamingAssistantMessage(
  messages: StreamDisplayMessage[],
  messageId: string,
  content: string
): StreamDisplayMessage[] {
  const index = messages.findIndex((message) => message.id === messageId);
  const next = [...messages];
  const message: StreamDisplayMessage = { id: messageId, role: "assistant", content };

  if (index >= 0) {
    next[index] = message;
    return next;
  }

  next.push(message);
  return next;
}
