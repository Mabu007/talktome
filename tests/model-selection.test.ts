import test from "node:test";
import assert from "node:assert/strict";
import { buildModelCandidates, normalizeModelId } from "../src/model-selection.js";

test("accepts an OpenRouter model ID including a free-tier suffix", () => {
  assert.equal(normalizeModelId("  z-ai/glm-5.3:free  "), "z-ai/glm-5.3:free");
});

test("extracts a model ID from an OpenRouter model-page URL", () => {
  assert.equal(
    normalizeModelId("https://openrouter.ai/models/z-ai/glm-5.3:free?tab=pricing"),
    "z-ai/glm-5.3:free"
  );
});

test("accepts the direct OpenRouter provider/model page URL format", () => {
  assert.equal(normalizeModelId("https://openrouter.ai/openai/gpt-4.1-mini"), "openai/gpt-4.1-mini");
});

test("rejects non-OpenRouter URLs and malformed model IDs", () => {
  assert.equal(normalizeModelId("https://example.com/provider/model"), null);
  assert.equal(normalizeModelId("http://openrouter.ai/provider/model"), null);
  assert.equal(normalizeModelId("provider"), null);
  assert.equal(normalizeModelId("provider/model/extra"), null);
  assert.equal(normalizeModelId("provider/model with spaces"), null);
});

test("blank input means use the server-configured model", () => {
  assert.equal(normalizeModelId("   "), null);
  assert.equal(normalizeModelId(undefined), null);
});

test("a selected model is authoritative and does not silently fall through to server defaults", () => {
  assert.deepEqual(
    buildModelCandidates(["z-ai/glm-5.3:free", "openai/gpt-4.1-mini"], "anthropic/claude-3.5-haiku"),
    ["anthropic/claude-3.5-haiku"]
  );
});

test("server defaults are used only when no model is selected", () => {
  assert.deepEqual(
    buildModelCandidates(["z-ai/glm-5.3:free", "openai/gpt-4.1-mini"], null),
    ["z-ai/glm-5.3:free", "openai/gpt-4.1-mini"]
  );
});
