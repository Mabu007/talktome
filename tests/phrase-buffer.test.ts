import test from "node:test";
import assert from "node:assert/strict";
import { PhraseBuffer } from "../src/phrase-buffer";

test("holds incomplete short text until a phrase boundary arrives", () => {
  const buffer = new PhraseBuffer(8, 90);
  assert.deepEqual(buffer.push("Hello"), []);
  assert.deepEqual(buffer.push(" there. How are you? "), ["Hello there.", "How are you?"]);
});

test("splits long unpunctuated text on word boundaries", () => {
  const buffer = new PhraseBuffer(8, 24);
  const pieces = buffer.push("one two three four five six seven eight nine");
  assert.ok(pieces.length >= 1);
  assert.ok(pieces.every((piece) => piece.length <= 24));
  assert.ok(pieces.every((piece) => !piece.startsWith(" ") && !piece.endsWith(" ")));
});

test("flush returns remaining text exactly once", () => {
  const buffer = new PhraseBuffer();
  buffer.push("A final phrase without punctuation");
  assert.equal(buffer.flush()[0], "A final phrase without punctuation");
  assert.deepEqual(buffer.flush(), []);
});

test("reset clears buffered content", () => {
  const buffer = new PhraseBuffer();
  buffer.push("This is not complete yet");
  buffer.reset();
  assert.deepEqual(buffer.flush(), []);
});
