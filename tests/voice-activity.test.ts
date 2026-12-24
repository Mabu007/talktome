import test from "node:test";
import assert from "node:assert/strict";
import { getVoiceActivityThreshold, VOICE_ACTIVITY_ONSET_MS } from "../src/voice-activity";

test("playback preserves the original echo guard without raising the normal threshold", () => {
  const normal = getVoiceActivityThreshold(0.006, false, false);
  const duringPlayback = getVoiceActivityThreshold(0.006, false, true);

  assert.ok(duringPlayback > normal);
  assert.equal(duringPlayback, normal * 1.55);
});

test("speech-active threshold remains lower than the idle threshold", () => {
  const idle = getVoiceActivityThreshold(0.006, false, false);
  const active = getVoiceActivityThreshold(0.006, true, false);

  assert.ok(active < idle);
});

test("playback does not add extra onset delay to voice interruption", () => {
  // The VAD onset remains 180 ms for normal and playback modes.
  assert.equal(VOICE_ACTIVITY_ONSET_MS, 180);
});

test("invalid noise floor is handled safely", () => {
  assert.equal(getVoiceActivityThreshold(Number.NaN, false, false), 0.014);
});
