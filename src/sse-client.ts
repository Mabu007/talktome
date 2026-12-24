export type ServerSentEvent = Record<string, unknown> & { type?: string; message?: string };

/**
 * Consume the app's one-data-line-per-event SSE protocol.
 * Only JSON decoding is caught; application callback errors must propagate.
 */
export async function consumeSseStream(
  stream: ReadableStream<Uint8Array>,
  onEvent: (event: ServerSentEvent) => void
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = false;

  const dispatch = (block: string): void => {
    const dataLines = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart());
    if (!dataLines.length) return;

    let event: ServerSentEvent;
    try {
      event = JSON.parse(dataLines.join("\n")) as ServerSentEvent;
    } catch {
      throw new Error("The chat server returned an invalid streaming event.");
    }

    if (event.type === "done" || event.type === "error") completed = true;
    onEvent(event);
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || "";
      for (const block of blocks) {
        dispatch(block);
        if (completed) {
          await reader.cancel().catch(() => undefined);
          return;
        }
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) dispatch(buffer);
    if (!completed) {
      throw new Error("The chat connection closed before the assistant finished replying.");
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}
