import test from "node:test";
import assert from "node:assert/strict";
import { shouldSpeakForPrompt } from "../src/chat-mode";

test("chat mode never starts text-to-speech", () => {
  assert.equal(shouldSpeakForPrompt("chat", false, false, true), false);
  assert.equal(shouldSpeakForPrompt("chat", false, true, true), false);
  assert.equal(shouldSpeakForPrompt("chat", true, true, true), false);
});

test("voice mode speaks mic turns only while voice is active", () => {
  assert.equal(shouldSpeakForPrompt("voice", true, true, false), true);
  assert.equal(shouldSpeakForPrompt("voice", true, false, true), false);
});

test("typed prompts in voice mode respect the audio reply preference", () => {
  assert.equal(shouldSpeakForPrompt("voice", false, false, false), false);
  assert.equal(shouldSpeakForPrompt("voice", false, false, true), true);
});
