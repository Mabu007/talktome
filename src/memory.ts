export interface MemoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export interface SavedMemory {
  id: string; content: string; category: string; createdAt: number; updatedAt: number;
}
export const MEMORY_STORAGE_KEY = "esirvibe.workspace.memory.v1";
const MAX_MEMORIES = 100;
const MAX_CONTENT_LENGTH = 500;

function createMemoryId(now: number): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return now.toString(36) + "-" + Math.random().toString(36).slice(2);
}

export function listMemories(storage: MemoryStorage): SavedMemory[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(MEMORY_STORAGE_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item: unknown): item is SavedMemory =>
      Boolean(item) && typeof item === "object" &&
      typeof (item as SavedMemory).id === "string" &&
      typeof (item as SavedMemory).content === "string" &&
      typeof (item as SavedMemory).category === "string"
    ).map((item) => ({
      id: item.id, content: item.content.slice(0, MAX_CONTENT_LENGTH),
      category: item.category.slice(0, 40),
      createdAt: Number(item.createdAt) || 0,
      updatedAt: Number(item.updatedAt) || Number(item.createdAt) || 0
    })).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_MEMORIES);
  } catch { return []; }
}

export function rememberMemory(storage: MemoryStorage, content: string, category = "general", now = Date.now()): SavedMemory {
  const cleanContent = String(content || "").trim().replace(/\s+/g, " ");
  if (cleanContent.length < 3) throw new Error("A memory must contain at least 3 characters.");
  if (cleanContent.length > MAX_CONTENT_LENGTH) throw new Error("A memory must be 500 characters or fewer.");
  const cleanCategory = String(category || "general").trim().slice(0, 40) || "general";
  const memories = listMemories(storage);
  const duplicateIndex = memories.findIndex((item) => item.content.toLocaleLowerCase() === cleanContent.toLocaleLowerCase());
  const existing = duplicateIndex >= 0 ? memories[duplicateIndex] : undefined;
  const memory: SavedMemory = {
    id: existing?.id || createMemoryId(now), content: cleanContent, category: cleanCategory,
    createdAt: existing?.createdAt || now, updatedAt: now
  };
  const next = duplicateIndex >= 0
    ? memories.map((item, index) => index === duplicateIndex ? memory : item)
    : [memory, ...memories];
  storage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(next.slice(0, MAX_MEMORIES)));
  return memory;
}

export function searchMemories(storage: MemoryStorage, query: string, limit = 8): SavedMemory[] {
  const memories = listMemories(storage);
  const tokens = String(query || "").toLocaleLowerCase().split(/[^a-z0-9]+/i).filter((part) => part.length > 1);
  const boundedLimit = Math.max(1, Math.min(20, Math.floor(limit) || 8));
  if (!tokens.length) return memories.slice(0, boundedLimit);
  return memories.map((memory) => {
    const haystack = (memory.category + " " + memory.content).toLocaleLowerCase();
    return { memory, score: tokens.reduce((total, token) => total + (haystack.includes(token) ? 1 : 0), 0) };
  }).filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || b.memory.updatedAt - a.memory.updatedAt)
    .slice(0, boundedLimit).map((item) => item.memory);
}

export function forgetMemories(storage: MemoryStorage, query: string): number {
  const cleanQuery = String(query || "").trim().toLocaleLowerCase();
  if (!cleanQuery) return 0;
  const memories = listMemories(storage);
  const remaining = memories.filter((memory) =>
    memory.id.toLocaleLowerCase() !== cleanQuery && !memory.content.toLocaleLowerCase().includes(cleanQuery)
  );
  const removed = memories.length - remaining.length;
  if (removed > 0) storage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(remaining));
  return removed;
}

export function clearMemories(storage: MemoryStorage): number {
  const count = listMemories(storage).length;
  storage.removeItem(MEMORY_STORAGE_KEY);
  return count;
}
