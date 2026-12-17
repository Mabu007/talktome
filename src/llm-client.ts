import type { ChatMessage } from "./types";
import type { LanguageModelEvent, LanguageModelProvider } from "./providers";

export async function* streamChat(
  messages: ChatMessage[],
  signal: AbortSignal
): AsyncGenerator<LanguageModelEvent> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages }),
    signal
  });

  if (!response.ok || !response.body) {
    const result = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(result.error || "The language model request failed.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    pending += decoder.decode(value, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop() || "";
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload) continue;
      const event = JSON.parse(payload) as LanguageModelEvent;
      yield event;
      if (event.type === "done" || event.type === "error") return;
    }
  }
}

export class HttpLanguageModelProvider implements LanguageModelProvider {
  async *stream(messages: ChatMessage[], signal: AbortSignal): AsyncGenerator<LanguageModelEvent> {
    yield* streamChat(messages, signal);
  }
}
