import test from "node:test";
import assert from "node:assert/strict";
import { consumeSseStream } from "../src/sse-client";

function streamFrom(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    }
  });
}

test("parses streamed deltas across network chunk boundaries", async () => {
  const events: Record<string, unknown>[] = [];
  await consumeSseStream(streamFrom([
    'data: {"type":"del',
    'ta","text":"Hey"}\n\n',
    'data: {"type":"done"}\n\n'
  ]), (event) => events.push(event));

  assert.deepEqual(events, [
    { type: "delta", text: "Hey" },
    { type: "done" }
  ]);
});

test("propagates application errors from an SSE event handler", async () => {
  await assert.rejects(
    consumeSseStream(streamFrom(['data: {"type":"error","message":"Model unavailable"}\n\n']), (event) => {
      if (event.type === "error") throw new Error(String(event.message));
    }),
    /Model unavailable/
  );
});

test("rejects malformed JSON instead of silently discarding it", async () => {
  await assert.rejects(
    consumeSseStream(streamFrom(['data: {not-json}\n\n']), () => undefined),
    /invalid streaming event/
  );
});

test("rejects streams that close without a done event", async () => {
  await assert.rejects(
    consumeSseStream(streamFrom(['data: {"type":"delta","text":"Partial"}\n\n']), () => undefined),
    /closed before the assistant finished/
  );
});
