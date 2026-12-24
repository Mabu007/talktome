import test from "node:test";
import assert from "node:assert/strict";
import { SpeechPhraseQueue } from "../src/speech-queue";

test("plays queued phrases in order without overlapping TTS calls", async () => {
  const spoken: string[] = [];
  let active = 0;
  let maximumActive = 0;

  const queue = new SpeechPhraseQueue(async (phrase) => {
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    await new Promise((resolve) => setTimeout(resolve, 2));
    spoken.push(phrase);
    active -= 1;
  });

  queue.enqueue("First sentence.");
  queue.enqueue("Second sentence.");
  queue.enqueue("Third sentence.");
  await queue.finish();

  assert.deepEqual(spoken, ["First sentence.", "Second sentence.", "Third sentence."]);
  assert.equal(maximumActive, 1);
});

test("finish waits for already queued phrases and rejects later enqueue", async () => {
  const spoken: string[] = [];
  const queue = new SpeechPhraseQueue(async (phrase) => {
    await new Promise((resolve) => setTimeout(resolve, 2));
    spoken.push(phrase);
  });

  queue.enqueue("Finish this phrase.");
  await queue.finish();

  assert.deepEqual(spoken, ["Finish this phrase."]);
  assert.throws(() => queue.enqueue("Too late."), /already been finished/);
});

test("a failed phrase stops later playback and is reported by finish", async () => {
  const spoken: string[] = [];
  const queue = new SpeechPhraseQueue(async (phrase) => {
    if (phrase === "Fail.") throw new Error("audio device failed");
    spoken.push(phrase);
  });

  queue.enqueue("First.");
  queue.enqueue("Fail.");
  queue.enqueue("Must not play.");
  await assert.rejects(queue.finish(), /audio device failed/);
  assert.deepEqual(spoken, ["First."]);
});

test("cancel discards phrases that have not started", async () => {
  const spoken: string[] = [];
  const queue = new SpeechPhraseQueue(async (phrase) => {
    spoken.push(phrase);
  });

  queue.enqueue("Will not be queued after cancellation.");
  queue.cancel();
  await queue.finish();
  assert.deepEqual(spoken, ["Will not be queued after cancellation."]);
});
