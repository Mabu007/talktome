import test from "node:test";
import assert from "node:assert/strict";
import { clearMemories, forgetMemories, listMemories, rememberMemory, searchMemories, type MemoryStorage } from "../src/memory";

function createStorage(): MemoryStorage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); }
  };
}

test("remember stores local memory and search finds relevant records", () => {
  const storage = createStorage();
  const memory = rememberMemory(storage, "The current project is eSirVibe.", "projects", 1000);
  assert.equal(listMemories(storage).length, 1);
  assert.equal(searchMemories(storage, "project eSirVibe")[0]?.id, memory.id);
});

test("remember updates exact duplicates instead of creating duplicate records", () => {
  const storage = createStorage();
  const first = rememberMemory(storage, "Prefers concise explanations.", "preferences", 1000);
  const second = rememberMemory(storage, "Prefers concise explanations.", "communication", 2000);
  assert.equal(listMemories(storage).length, 1);
  assert.equal(second.id, first.id);
  assert.equal(second.createdAt, 1000);
  assert.equal(second.updatedAt, 2000);
  assert.equal(second.category, "communication");
});

test("forget removes matching content and clear removes all records", () => {
  const storage = createStorage();
  rememberMemory(storage, "Build eSirVibe with voice-first interaction.", "project", 1000);
  rememberMemory(storage, "Use short, direct answers.", "preference", 2000);
  assert.equal(forgetMemories(storage, "voice-first"), 1);
  assert.equal(listMemories(storage).length, 1);
  assert.equal(clearMemories(storage), 1);
  assert.deepEqual(listMemories(storage), []);
});

test("invalid and oversized memories are rejected", () => {
  const storage = createStorage();
  assert.throws(() => rememberMemory(storage, "ok"), /at least 3/);
  assert.throws(() => rememberMemory(storage, "x".repeat(501)), /500 characters/);
});

test("corrupt local storage fails closed without throwing", () => {
  const storage = createStorage();
  storage.setItem("esirvibe.workspace.memory.v1", "{not-json");
  assert.deepEqual(listMemories(storage), []);
  assert.deepEqual(searchMemories(storage, "anything"), []);
});
