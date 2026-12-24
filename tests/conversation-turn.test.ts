import test from "node:test";
import assert from "node:assert/strict";
import { isCurrentTurn } from "../src/conversation-turn";

test("only the controller currently stored in state owns the turn", () => {
  const original = {};
  const replacement = {};
  assert.equal(isCurrentTurn(original, original), true);
  assert.equal(isCurrentTurn(replacement, original), false);
  assert.equal(isCurrentTurn(null, original), false);
});
