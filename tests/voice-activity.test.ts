import test from "node:test";
import assert from "node:assert/strict";
import { getVoiceActivityOnsetMs, getVoiceActivityThreshold } from "../src/voice-activity";

test("playback uses a stricter voice activity threshold to reduce speaker echo", () => {
  const normal = getVoiceActivityThreshold(0.006, false, false);
  const duringPlayback = getVoiceActivityThreshold(0.006, false, true);

  assert.ok(duringPlayback > normal);
  assert.equal(duringPlayback, normal * 2.4);
});

test("speech-active threshold remains lower than the idle threshold", () => {
  const idle = getVoiceActivityThreshold(0.006, false, false);
  const active = getVoiceActivityThreshold(0.006, true, false);

  assert.ok(active < idle);
});

test("playback requires a slightly longer onset to reject short echo spikes", () => {
  assert.equal(getVoiceActivityOnsetMs(false), 180);
  assert.equal(getVoiceActivityOnsetMs(true), 280);
});

test("invalid noise floor is handled safely", () => {
  assert.equal(getVoiceActivityThreshold(Number.NaN, false, false), 0.014);
});
