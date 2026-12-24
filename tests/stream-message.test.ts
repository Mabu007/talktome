import test from "node:test";
import assert from "node:assert/strict";
import { upsertStreamingAssistantMessage } from "../src/stream-message.js";

test("updates one stable assistant bubble as streamed text grows", () => {
  const first = upsertStreamingAssistantMessage(
    [{ role: "user", content: "hey" }, { id: "turn-1", role: "assistant", content: "…" }],
    "turn-1",
    "Hey"
  );
  const second = upsertStreamingAssistantMessage(first, "turn-1", "Hey there");
  const third = upsertStreamingAssistantMessage(second, "turn-1", "Hey there. How can I help?");

  assert.equal(third.length, 2);
  assert.deepEqual(third[1], {
    id: "turn-1",
    role: "assistant",
    content: "Hey there. How can I help?"
  });
});

test("does not depend on the assistant message being the last array item", () => {
  const messages = [
    { role: "user" as const, content: "first" },
    { id: "turn-1", role: "assistant" as const, content: "Partial" },
    { role: "user" as const, content: "second" }
  ];

  const next = upsertStreamingAssistantMessage(messages, "turn-1", "Complete");
  assert.equal(next.length, 3);
  assert.equal(next[1].content, "Complete");
  assert.equal(next[2].content, "second");
});

test("adds a bubble only when the turn ID has not been inserted yet", () => {
  const next = upsertStreamingAssistantMessage([], "turn-2", "Hello");
  assert.equal(next.length, 1);
  assert.equal(next[0].id, "turn-2");
});
