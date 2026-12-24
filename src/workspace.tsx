import * as React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Excalidraw, convertToExcalidrawElements } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import "./workspace.css";
import { VoiceInputController } from "./voice-input";
import { PhraseBuffer } from "./phrase-buffer";
import { SpeechPhraseQueue } from "./speech-queue";
import { isCurrentTurn } from "./conversation-turn";
import { shouldSpeakForPrompt } from "./chat-mode";
import { normalizeModelId } from "./model-selection";
import { upsertStreamingAssistantMessage } from "./stream-message";
import { buildLessonSkeletons } from "./lesson-board.js";
import { consumeSseStream } from "./sse-client";
import { clearMemories, forgetMemories, listMemories, rememberMemory, searchMemories, type SavedMemory } from "./memory";
import { SirVibes, type SirVibesMood } from "./sir-vibes";
import type { CameraPresenceProvider } from "./camera";
import type { PhononTTS as PhononTtsEngine } from "phonon-tts";

type CanvasApi = {
  getSceneElements: () => any[];
  getAppState: () => any;
  getFiles: () => Record<string, any>;
  updateScene: (data: any) => void;
  scrollToContent?: (elements?: any[], options?: any) => void;
  setActiveTool?: (tool: { type: string; locked?: boolean }) => void;
};

type DisplayMessage = { id?: string; role: "user" | "assistant"; content: string };
type LlmMessage = {
  role: "user" | "assistant" | "tool";
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }>;
};
type BoardState = { elements: any[]; appState: Record<string, any>; files: Record<string, any> };
type ChatDocument = {
  id: string; title: string; createdAt: number; updatedAt: number;
  messages: DisplayMessage[]; history: LlmMessage[];
};
type DrawingDocument = {
  id: string; title: string; createdAt: number; updatedAt: number;
  board: BoardState; messages: DisplayMessage[]; history: LlmMessage[];
  chats?: ChatDocument[]; activeChatId?: string | null;
};
type WorkspaceData = {
  id: string; title: string; activeDrawingId: string | null; createdAt: number; updatedAt: number;
  drawings: DrawingDocument[]; messages: DisplayMessage[]; history: LlmMessage[]; board: BoardState;
  chats: ChatDocument[]; activeChatId: string | null;
};
type ToolCall = { id: string; name: string; arguments: string };

const WORKSPACE_KEY = "esirvibe.workspace.drawings.v1";
const LEGACY_WORKSPACE_KEY = "talktome.workspace.graph.v1";
const BACKGROUND_KEY = "talktome.workspace.background.v1";
const AUDIO_REPLIES_KEY = "esirvibe.audio-replies.v1";
const MODEL_SELECTION_KEY = "esirvibe.openrouter-model.v1";
type WorkspaceMode = "voice" | "chat";
type BackgroundMode = "grid" | "dots" | "blank";

function readBackgroundPreference(): BackgroundMode {
  try {
    const saved = localStorage.getItem(BACKGROUND_KEY);
    return saved === "grid" || saved === "blank" || saved === "dots" ? saved : "grid";
  } catch { return "grid"; }
}

function readModelPreference(): string {
  try {
    return normalizeModelId(localStorage.getItem(MODEL_SELECTION_KEY)) || "";
  } catch { return ""; }
}
const ExcalidrawCanvas = Excalidraw as React.ComponentType<any>;

function createEmptyChat(title = "New chat"): ChatDocument {
  const now = Date.now();
  return { id: crypto.randomUUID(), title, createdAt: now, updatedAt: now, messages: [], history: [] };
}

function restoreChatSessions(
  savedChats: unknown,
  legacyMessages: unknown,
  legacyHistory: unknown
): ChatDocument[] {
  if (Array.isArray(savedChats)) {
    const restored = savedChats
      .filter((chat: any) => chat && typeof chat === "object")
      .map((chat: any) => ({
        id: typeof chat.id === "string" ? chat.id : crypto.randomUUID(),
        title: typeof chat.title === "string" && chat.title.trim() ? chat.title : "New chat",
        createdAt: Number(chat.createdAt) || Date.now(),
        updatedAt: Number(chat.updatedAt) || Date.now(),
        messages: Array.isArray(chat.messages)
          ? chat.messages.filter((message: any) => message && (message.role === "user" || message.role === "assistant") && typeof message.content === "string")
          : [],
        history: Array.isArray(chat.history) ? chat.history : []
      }));
    if (restored.length) return restored;
  }

  const messages = Array.isArray(legacyMessages)
    ? legacyMessages.filter((message: any) => message && (message.role === "user" || message.role === "assistant") && typeof message.content === "string")
    : [];
  const history = Array.isArray(legacyHistory) ? legacyHistory : [];
  const firstPrompt = messages.find((message: DisplayMessage) => message.role === "user")?.content || "";
  const title = firstPrompt.trim()
    ? firstPrompt.trim().replace(/\s+/g, " ").slice(0, 42)
    : (messages.length || history.length ? "Previous chat" : "New chat");
  const now = Date.now();
  return [{ id: crypto.randomUUID(), title, createdAt: now, updatedAt: now, messages, history }];
}

function createEmptyWorkspace(title = "Untitled drawing"): WorkspaceData {
  const now = Date.now();
  const chat = createEmptyChat();
  return {
    id: crypto.randomUUID(), title, activeDrawingId: null, createdAt: now, updatedAt: now,
    drawings: [], messages: [], history: [], chats: [chat], activeChatId: chat.id,
    board: { elements: [], appState: {}, files: {} }
  };
}

function loadWorkspace(): WorkspaceData {
  try {
    const raw = localStorage.getItem(WORKSPACE_KEY) || localStorage.getItem(LEGACY_WORKSPACE_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved && saved.board) {
        const base = createEmptyWorkspace(typeof saved.title === "string" ? saved.title : "Untitled drawing");
        const chats = restoreChatSessions(saved.chats, saved.messages, saved.history);
        const activeChatId = typeof saved.activeChatId === "string" && chats.some((chat) => chat.id === saved.activeChatId)
          ? saved.activeChatId
          : chats[0]?.id || null;
        const activeChat = chats.find((chat) => chat.id === activeChatId);
        return {
          ...base, id: typeof saved.id === "string" ? saved.id : base.id,
          title: typeof saved.title === "string" ? saved.title : base.title,
          activeDrawingId: typeof saved.activeDrawingId === "string" ? saved.activeDrawingId : null,
          createdAt: Number(saved.createdAt) || base.createdAt, updatedAt: Number(saved.updatedAt) || base.updatedAt,
          drawings: Array.isArray(saved.drawings) ? saved.drawings.filter((item: any) => item && typeof item.id === "string" && item.board) : [],
          chats, activeChatId,
          messages: activeChat?.messages || [],
          history: activeChat?.history || [],
          board: { elements: Array.isArray(saved.board.elements) ? saved.board.elements : [],
            appState: saved.board.appState || {}, files: saved.board.files || {} }
        };
      }
    }
  } catch { /* Recover with a clean drawing. */ }
  return createEmptyWorkspace();
}

function splitSpeechText(raw: string, maxLength = 220): string[] {
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, "Code example omitted.")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^\s{0,3}#{1,6}\s*/gm, "")
    .replace(/[>*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return [];

  const sentences = cleaned.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [cleaned];
  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    const part = sentence.trim();
    if (!part) continue;
    if (part.length > maxLength) {
      if (current) { chunks.push(current); current = ""; }
      const words = part.split(/\s+/);
      let segment = "";
      for (const word of words) {
        const candidate = segment ? segment + " " + word : word;
        if (candidate.length > maxLength && segment) {
          chunks.push(segment);
          segment = word;
        } else segment = candidate;
      }
      if (segment) chunks.push(segment);
      continue;
    }
    const candidate = current ? current + " " + part : part;
    if (candidate.length > maxLength && current) {
      chunks.push(current);
      current = part;
    } else current = candidate;
  }
  if (current) chunks.push(current);
  return chunks;
}

function Icon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    spark: <><path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Z"/><path d="m19 14 .9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14Z"/></>,
    layers: <><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 16 9 5 9-5"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.8 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.8-1l-1.7.7-1.4-2.4 1.4-1.1a7 7 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.8-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.8 1l1.7-.7 1.4 2.4-1.4 1.1a7 7 0 0 1 0 2Z"/></>,
    message: <><path d="M21 11.5a8.4 8.4 0 0 1-9 8.5 9.4 9.4 0 0 1-4-.9L3 21l1.9-4.4A8.2 8.2 0 0 1 3 11.5 8.4 8.4 0 0 1 12 3a8.4 8.4 0 0 1 9 8.5Z"/><path d="M8 12h8M8 8h5"/></>,
    plus: <><path d="M12 5v14M5 12h14"/></>,
    download: <><path d="M12 3v12m-5-5 5 5 5-5"/><path d="M4 19v2h16v-2"/></>,
    image: <><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><path d="m21 15-5-5L5 20"/></>,
    volume: <><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15 9a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12"/></>,
    volumeOff: <><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="m16 9 5 6m0-6-5 6"/></>,
    chevron: <path d="m6 9 6 6 6-6"/>,
    close: <><path d="m6 6 12 12M18 6 6 18"/></>,
    send: <><path d="m22 2-7 20-4-9-9-4 20-7Z"/><path d="M22 2 11 13"/></>,
    check: <path d="m5 12 4 4L19 6"/>,
    trash: <><path d="M3 6h18M8 6V4h8v2m-9 0 1 15h8l1-15M10 10v7m4-7v7"/></>,
    file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/></>,
    board: <><rect x="3" y="4" width="18" height="15" rx="2"/><path d="M8 22h8m-4-3v3"/></>,
    arrow: <><path d="M5 12h14m-6-6 6 6-6 6"/></>,
    square: <rect x="4" y="4" width="16" height="16" rx="1.5"/>,
    cursor: <><path d="m5 3 14 12-7 1-3 6L5 3Z"/><path d="m12 16 3 5"/></>,
    text: <><path d="M4 6V4h16v2M12 4v16m-3 0h6"/></>,
    diamond: <path d="m12 3 9 9-9 9-9-9 9-9Z"/>,
    circle: <circle cx="12" cy="12" r="8.5"/>,
    line: <path d="M4 20 20 4"/>,
    pen: <><path d="m4 20 4.4-1 10.8-10.8a2.1 2.1 0 0 0-3-3L5.4 16 4 20Z"/><path d="m14.8 6.2 3 3"/></>,
    hand: <><path d="M8 11V5a1.5 1.5 0 0 1 3 0v5-6a1.5 1.5 0 0 1 3 0v6-4a1.5 1.5 0 0 1 3 0v6-2a1.5 1.5 0 0 1 3 0v5c0 4-2.5 7-6.5 7h-1c-2 0-3.5-.8-4.8-2.4L5 16.5a1.8 1.8 0 0 1 2.7-2.4L9 15"/></>,
    eraser: <><path d="m7 18-3-3a2 2 0 0 1 0-2.8l8.2-8.2a2 2 0 0 1 2.8 0l5 5a2 2 0 0 1 0 2.8L12 20H8l-1-2Z"/><path d="m10 8 7 7"/></>,
    mic: <><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3m-4 0h8"/></>,
    camera: <><rect x="3" y="7" width="18" height="13" rx="2"/><path d="m8 7 1.5-3h5L16 7"/><circle cx="12" cy="13.5" r="3.2"/></>,
    user: <><circle cx="12" cy="8" r="3.5"/><path d="M5 21a7 7 0 0 1 14 0"/></>,
    palette: <><path d="M12 3a9 9 0 1 0 0 18h1.3a2 2 0 0 0 1.2-3.6 1.5 1.5 0 0 1 .9-2.7H17a4 4 0 0 0 4-4c0-4.3-4-7.7-9-7.7Z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7.5" r="1"/><circle cx="15" cy="8" r="1"/></>,
    grid: <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
    dots: <><circle cx="5" cy="5" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="19" cy="5" r="1"/><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="19" r="1"/><circle cx="12" cy="19" r="1"/><circle cx="19" cy="19" r="1"/></>,
    blank: <><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 7h10v10H7z"/></>,
    stop: <rect x="6" y="6" width="12" height="12" rx="2"/>,
    eye: <><path d="M2.5 12s3.2-6 9.5-6 9.5 6 9.5 6-3.2 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/></>,
    eyeOff: <><path d="m3 3 18 18"/><path d="M10.6 6.2A10.5 10.5 0 0 1 12 6c6.3 0 9.5 6 9.5 6a16 16 0 0 1-3.2 3.8M6.2 6.3C3.8 7.9 2.5 12 2.5 12s3.2 6 9.5 6c1.4 0 2.6-.3 3.7-.8"/></>
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name] || paths.spark}</svg>;
}

function parseToolArguments(raw: string): Record<string, any> {
  try {
    const value = JSON.parse(raw || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function bounded(value: unknown, fallback: number, min: number, max: number): number {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? Math.min(max, Math.max(min, numberValue)) : fallback;
}

function executeCanvasTool(api: CanvasApi, call: ToolCall): unknown {
  const args = parseToolArguments(call.arguments);
  const current = api.getSceneElements();

  const appendSkeletons = (skeletons: any[]) => {
    const created = convertToExcalidrawElements(skeletons, { regenerateIds: false });
    api.updateScene({ elements: [...current, ...created] });
    api.scrollToContent?.(created, { fitToContent: true, animate: true });
    return { created: created.length, elementIds: created.map((element: any) => element.id) };
  };

  switch (call.name) {
    case "board_draw_lesson": {
      const lesson = buildLessonSkeletons(args);
      if ("error" in lesson) return { error: lesson.error };
      const result = appendSkeletons(lesson.elements);
      return { ...result, layout: lesson.layout, sectionCount: lesson.sectionCount };
    }
    case "board_create_text": {
      const text = String(args.text || "").slice(0, 2000);
      if (!text) return { error: "Text is required." };
      return appendSkeletons([{
        type: "text",
        x: bounded(args.x, 100, -10000, 10000),
        y: bounded(args.y, 100, -10000, 10000),
        text,
        fontSize: bounded(args.fontSize, 24, 10, 72),
        strokeColor: typeof args.color === "string" ? args.color : "#202124"
      }]);
    }
    case "board_create_shape": {
      const shapeMap: Record<string, string> = {
        rectangle: "rectangle",
        ellipse: "ellipse",
        diamond: "diamond",
        sticky_note: "rectangle"
      };
      const type = shapeMap[String(args.shape)];
      if (!type) return { error: "Unsupported shape." };
      const item: Record<string, any> = {
        type,
        x: bounded(args.x, 100, -10000, 10000),
        y: bounded(args.y, 100, -10000, 10000),
        width: bounded(args.width, 220, 50, 1200),
        height: bounded(args.height, 130, 50, 900),
        strokeColor: typeof args.strokeColor === "string" ? args.strokeColor : "#343a40"
      };
      if (typeof args.backgroundColor === "string") item.backgroundColor = args.backgroundColor;
      else if (args.shape === "sticky_note") item.backgroundColor = "#fff2a8";
      if (typeof args.label === "string" && args.label.trim()) {
        item.label = { text: args.label.slice(0, 500), fontSize: 20 };
      }
      return appendSkeletons([item]);
    }
    case "board_create_arrow": {
      return appendSkeletons([{
        type: "arrow",
        x: bounded(args.x, 100, -10000, 10000),
        y: bounded(args.y, 100, -10000, 10000),
        width: bounded(args.width, 180, -2000, 2000),
        height: bounded(args.height, 0, -2000, 2000),
        strokeColor: typeof args.strokeColor === "string" ? args.strokeColor : "#343a40",
        ...(typeof args.label === "string" && args.label.trim()
          ? { label: { text: args.label.slice(0, 200) } }
          : {})
      }]);
    }
    case "board_create_flowchart": {
      const nodes = Array.isArray(args.nodes) ? args.nodes.slice(0, 24) : [];
      const edges = Array.isArray(args.edges) ? args.edges.slice(0, 32) : [];
      if (!nodes.length) return { error: "At least one node is required." };
      const idMap = new Map<string, string>();
      const nodeSkeletons = nodes.map((node: any, index: number) => {
        const id = "node-" + crypto.randomUUID();
        idMap.set(String(node.id ?? index), id);
        const shape = node.shape === "ellipse" || node.shape === "diamond" || node.shape === "sticky_note"
          ? (node.shape === "sticky_note" ? "rectangle" : node.shape)
          : "rectangle";
        return {
          id,
          type: shape,
          x: bounded(node.x, 100 + (index % 4) * 270, -10000, 10000),
          y: bounded(node.y, 120 + Math.floor(index / 4) * 190, -10000, 10000),
          width: bounded(node.width, 210, 80, 700),
          height: bounded(node.height, 110, 70, 500),
          strokeColor: typeof node.strokeColor === "string" ? node.strokeColor : "#343a40",
          backgroundColor: typeof node.backgroundColor === "string" ? node.backgroundColor : "#e8f1ff",
          label: { text: String(node.label || "Step " + (index + 1)).slice(0, 180), fontSize: 18 }
        };
      });
      const edgeSkeletons = edges.flatMap((edge: any) => {
        const startId = idMap.get(String(edge.from));
        const endId = idMap.get(String(edge.to));
        if (!startId || !endId || startId === endId) return [];
        return [{
          type: "arrow",
          x: 0,
          y: 0,
          width: 100,
          height: 0,
          strokeColor: "#64748b",
          start: { id: startId },
          end: { id: endId },
          ...(typeof edge.label === "string" && edge.label ? { label: { text: edge.label.slice(0, 100) } } : {})
        }];
      });
      return appendSkeletons([...nodeSkeletons, ...edgeSkeletons]);
    }
    case "board_update_selected": {
      const selected = api.getAppState()?.selectedElementIds || {};
      const selectedIds = new Set(Object.keys(selected).filter((id) => selected[id]));
      if (!selectedIds.size) return { error: "Select one or more objects first." };
      const changes: Record<string, any> = {};
      const deltaX = bounded(args.deltaX, 0, -3000, 3000);
      const deltaY = bounded(args.deltaY, 0, -3000, 3000);
      if (typeof args.strokeColor === "string") changes.strokeColor = args.strokeColor;
      if (typeof args.backgroundColor === "string") changes.backgroundColor = args.backgroundColor;
      if (typeof args.opacity === "number") changes.opacity = bounded(args.opacity, 100, 10, 100);
      if (!Object.keys(changes).length && !deltaX && !deltaY) return { error: "No supported changes were supplied." };
      api.updateScene({
        elements: current.map((element) => selectedIds.has(element.id) ? { ...element, ...changes, x: element.x + deltaX, y: element.y + deltaY, version: (element.version || 0) + 1 } : element)
      });
      return { updated: selectedIds.size, changes };
    }
    case "board_delete_selected": {
      const selected = api.getAppState()?.selectedElementIds || {};
      const selectedIds = new Set(Object.keys(selected).filter((id) => selected[id]));
      if (!selectedIds.size) return { deleted: 0, message: "Nothing is selected." };
      api.updateScene({ elements: current.filter((element) => !selectedIds.has(element.id)) });
      return { deleted: selectedIds.size };
    }
    case "board_clear":
      api.updateScene({ elements: [] });
      return { cleared: true };
    case "board_zoom_to_fit":
      api.scrollToContent?.(current, { fitToContent: true, animate: true });
      return { fitted: true, elements: current.length };
    case "board_get_summary":
      return {
        count: current.length,
        elements: current.slice(-80).map((element: any) => ({
          id: element.id,
          type: element.type,
          x: Math.round(element.x || 0),
          y: Math.round(element.y || 0),
          width: Math.round(element.width || 0),
          height: Math.round(element.height || 0),
          text: typeof element.text === "string" ? element.text.slice(0, 160) : undefined,
          color: element.strokeColor
        }))
      };
    case "get_local_time":
      return { localTime: new Date().toLocaleString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
    default:
      return { error: "This tool is not available in the workspace." };
  }
}


function runLocalDemoAgent(prompt: string, api: CanvasApi): string {
  const query = prompt.toLowerCase();
  const wantsVisual = /\b(draw|diagram|flowchart|mind map|concept map|visuali[sz]e|plot|graph|illustrate)\b|explain visually|solve visually/.test(query) || /[-+]?\d*\.?\d*x\s*[+-]?\s*\d+\s*=/.test(query);

  if (!wantsVisual) {
    return "I'm here. The whiteboard and Sir Vibe are running in local demo mode, so you can explore the workspace without connecting an AI provider. Try asking me to draw a flowchart, explain a concept visually, or map out an idea. Your board and conversations save in this browser.";
  }

  const requestedTopic = prompt.replace(/^(please\s+)?(draw|explain|teach me|show me|visualise|visualize|map)\s+(a|an|the)?\s*/i, "").trim();
  let title = requestedTopic ? "A visual guide to " + requestedTopic.slice(0, 48) : "A simple learning map";
  let labels = ["Start with the question", "Identify the key idea", "Break it into parts", "Work through an example", "Check what you understand"];

  if (/\b(machine learning|artificial intelligence|\bai\b|model training)\b/.test(query)) {
    title = "How machine learning works";
    labels = ["Collect example data", "Clean and prepare data", "Train a model", "Test its predictions", "Improve with feedback"];
  } else if (/\b(voice assistant|voice agent|speech|talking assistant|sir vibe)\b/.test(query)) {
    title = "How a voice assistant works";
    labels = ["You speak", "Speech recognition", "Language model", "Text-to-speech", "You hear the reply"];
  } else if (/\b(quadratic)\b/.test(query)) {
    title = "The quadratic formula";
    labels = ["Write ax² + bx + c = 0", "Calculate b² − 4ac", "Substitute into the formula", "Evaluate both roots", "Check each solution"];
  } else if (/\b(algebra|equation|maths|mathematics)\b/.test(query)) {
    title = "A visual guide to algebra";
    labels = ["Understand the unknown", "Keep both sides balanced", "Use inverse operations", "Work through an example", "Check by substitution"];
  } else if (/\b(photosynthesis|plant|biology|life science)\b/.test(query)) {
    title = "How photosynthesis works";
    labels = ["Sunlight reaches the leaf", "Roots absorb water", "Leaves take in carbon dioxide", "Glucose is produced", "Oxygen is released"];
  } else if (/\b(project|plan|business|startup|roadmap)\b/.test(query)) {
    title = "A practical project roadmap";
    labels = ["Define the outcome", "Understand the people", "Plan the smallest version", "Build and test", "Learn and improve"];
  }

  const linearEquation = prompt.match(/(-?\d*\.?\d*)\s*x\s*([+-]\s*\d+(?:\.\d+)?)?\s*=\s*(-?\d+(?:\.\d+)?)/i);
  if (linearEquation && !/[xX]\s*(?:\^2|²)/.test(prompt) && !/quadratic/.test(query) && /\b(solve|equation|maths|mathematics|algebra)\b|=/.test(query)) {
    const rawA = linearEquation[1];
    const coefficient = !rawA || rawA === "+" ? 1 : rawA === "-" ? -1 : Number(rawA);
    const rawB = linearEquation[2] || "0";
    const constant = Number(rawB.replace(/\s/g, ""));
    const rightSide = Number(linearEquation[3]);
    if (Number.isFinite(coefficient) && coefficient !== 0 && Number.isFinite(constant) && Number.isFinite(rightSide)) {
      const afterInverse = rightSide - constant;
      const answer = afterInverse / coefficient;
      const fmt = (value: number) => Number(value.toFixed(4)).toString();
      const worked = [
        "Solve: " + linearEquation[0],
        (constant === 0 ? "Keep the x term on the left." : "1. Subtract " + fmt(constant) + " from both sides.") + "   " + fmt(coefficient) + "x = " + fmt(afterInverse),
        "2. Divide both sides by " + fmt(coefficient) + ".",
        "x = " + fmt(answer),
        "Check: " + fmt(coefficient) + " × " + fmt(answer) + (constant < 0 ? " − " + fmt(Math.abs(constant)) : " + " + fmt(constant)) + " = " + fmt(rightSide),
        "Final answer: x = " + fmt(answer)
      ];
      worked.forEach((line, index) => executeCanvasTool(api, {
        id: "local-maths-" + index, name: "board_create_text",
        arguments: JSON.stringify({ text: line, x: 110, y: 130 + index * 62, fontSize: index === worked.length - 1 ? 26 : 20, color: index === worked.length - 1 ? "#24744f" : "#343348" })
      }));
      return "I solved the linear equation and wrote the inverse-operation steps and a substitution check on the canvas. This local solver covers simple one-variable linear equations; for more advanced algebra, proofs, graphs, calculus and other subjects, connect a reasoning model when ready.";
    }
  }

  const nodes = labels.map((label, index) => ({
    id: "step-" + index,
    label,
    x: 90 + index * 238,
    y: 190,
    width: 190,
    height: 112,
    shape: index === 0 ? "ellipse" : index === labels.length - 1 ? "diamond" : "rectangle",
    backgroundColor: index === 0 ? "#e6f3ff" : index === labels.length - 1 ? "#e8f7ed" : "#fff3dc",
    strokeColor: "#8b7cc7"
  }));
  const edges = labels.slice(1).map((_, index) => ({
    from: "step-" + index,
    to: "step-" + (index + 1)
  }));

  executeCanvasTool(api, {
    id: "local-demo-title",
    name: "board_create_text",
    arguments: JSON.stringify({
      text: title,
      x: 105,
      y: 105,
      fontSize: 28,
      color: "#3f376c"
    })
  });

  const result = executeCanvasTool(api, {
    id: "local-demo-flow",
    name: "board_create_flowchart",
    arguments: JSON.stringify({ nodes, edges })
  }) as { error?: string; created?: number };

  if (result?.error) return "I couldn't add that diagram: " + result.error;

  return "I've drawn **" + title + "** on your whiteboard. Follow the steps from left to right, then select any shape to edit it. This is the built-in local demo agent: it works without API keys. Connect an AI provider later when you're ready for open-ended reasoning.";
}

async function streamCompletion(
  history: LlmMessage[],
  signal: AbortSignal,
  onEvent: (event: Record<string, any>) => void,
  workspaceContext: string,
  selectedModel: string
): Promise<void> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: history, workspaceContext, model: selectedModel || undefined }),
    signal
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.error || `The assistant request failed (HTTP ${response.status}).`);
  }
  if (!response.body) throw new Error("Streaming is not supported by this browser.");
  await consumeSseStream(response.body, onEvent);
}

function App() {
  const [workspace, setWorkspace] = useState<WorkspaceData>(loadWorkspace);
  const [llmConfigured, setLlmConfigured] = useState(false);
  const [sttConfigured, setSttConfigured] = useState(false);
  const [serverDefaultModel, setServerDefaultModel] = useState("");
  const [selectedModel, setSelectedModel] = useState<string>(readModelPreference);
  const [modelDraft, setModelDraft] = useState<string>(readModelPreference);
  const [modelFeedback, setModelFeedback] = useState("");
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupProgress, setSetupProgress] = useState(0);
  const [setupMessage, setSetupMessage] = useState("Prepare the optional on-device voice models.");
  const [setupError, setSetupError] = useState("");
  const [savedMemories, setSavedMemories] = useState<SavedMemory[]>(() => {
    try { return listMemories(localStorage); } catch { return []; }
  });
  const [audioRepliesEnabled, setAudioRepliesEnabled] = useState(() => {
    try { return localStorage.getItem(AUDIO_REPLIES_KEY) === "on"; } catch { return false; }
  });
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [panel, setPanel] = useState<"assistant" | null>("assistant");
  const [draft, setDraft] = useState("");
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("chat");
  const [backgroundMode, setBackgroundMode] = useState<BackgroundMode>(readBackgroundPreference);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [activeTool, setActiveTool] = useState("selection");
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState("Microphone off");
  const [voiceInterim, setVoiceInterim] = useState("");
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStatus, setCameraStatus] = useState("Camera off");
  const [faceCount, setFaceCount] = useState(-1);
  const [sirMood, setSirMood] = useState<SirVibesMood>("idle");
  const [sirMouthLevel, setSirMouthLevel] = useState(0);
  const [sirPosition, setSirPosition] = useState<{ x: number; y: number } | null>(null);
  const [sirGaze, setSirGaze] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("Saved locally");
  const [notice, setNotice] = useState("");
  const [drawingsOpen, setDrawingsOpen] = useState(false);
  const [renamingDrawingId, setRenamingDrawingId] = useState<string | null>(null);
  const [renameDrawingTitle, setRenameDrawingTitle] = useState("");
  const [chatPosition, setChatPosition] = useState({ x: 24, y: 20 });
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const cameraProviderRef = useRef<CameraPresenceProvider | null>(null);
  const apiRef = useRef<CanvasApi | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const voiceActiveRef = useRef(false);
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const llmConfiguredRef = useRef(false);
  const llmConfigReadyRef = useRef(false);
  const persistTimer = useRef<number | null>(null);
  const workspacePersistTimer = useRef<number | null>(null);
  const workspaceRef = useRef(workspace);
  const lastPersistedWorkspaceRef = useRef("");
  const lastCanvasChangeRef = useRef("");
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const phononRef = useRef<PhononTtsEngine | null>(null);
  const phononLoadingRef = useRef<Promise<PhononTtsEngine> | null>(null);
  const speechAbortRef = useRef<AbortController | null>(null);
  const speechContextRef = useRef<AudioContext | null>(null);
  const sirManuallyMovedRef = useRef(false);
  const chatDragRef = useRef<{ pointerId: number; x: number; y: number; left: number; top: number } | null>(null);
  const workspaceMenuRef = useRef<HTMLDivElement | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);
  const pendingToolRef = useRef<string | null>(null);
  const voiceControllerRef = useRef<VoiceInputController | null>(null);
  const voiceQueueRef = useRef<string[]>([]);
  const voicePromptRef = useRef<(text: string) => void>(() => undefined);
  workspaceRef.current = workspace;
  const currentDrawingId = workspace.activeDrawingId;
  const updateCurrent = useCallback((updater: (current: WorkspaceData) => WorkspaceData) => {
    setWorkspace((previous) => {
      let next = updater(previous);
      const chatChanged = next.activeChatId !== previous.activeChatId ||
        next.messages !== previous.messages || next.history !== previous.history;
      const activeChat = next.chats.find((chat) => chat.id === next.activeChatId);
      if (activeChat && chatChanged) {
        const firstPrompt = next.messages.find((message) => message.role === "user")?.content || "";
        const title = activeChat.title === "New chat" && firstPrompt.trim()
          ? firstPrompt.trim().replace(/\s+/g, " ").slice(0, 42)
          : activeChat.title;
        const chatUpdatedAt = Date.now();
        next = {
          ...next,
          chats: next.chats.map((chat) => chat.id === activeChat.id
            ? { ...chat, title, messages: next.messages, history: next.history, updatedAt: chatUpdatedAt }
            : chat)
        };
      }
      if (!next.activeDrawingId) return next;
      const updatedAt = Date.now();
      const saved: DrawingDocument = {
        id: next.activeDrawingId, title: next.title, createdAt: next.createdAt, updatedAt,
        board: next.board, messages: next.messages, history: next.history,
        chats: next.chats, activeChatId: next.activeChatId
      };
      return {
        ...next, updatedAt,
        drawings: next.drawings.map((drawing) => drawing.id === next.activeDrawingId ? saved : drawing)
      };
    });
  }, []);

  const workspaceContext = useMemo(() => JSON.stringify({
    description: "The active conversation and current whiteboard. Use recent conversation and visible board content only when relevant.",
    drawingTitle: workspace.title,
    activeChatTitle: workspace.chats.find((chat) => chat.id === workspace.activeChatId)?.title || "New chat",
    elementCount: workspace.board.elements.length,
    recentConversation: workspace.messages.slice(-8).map((message) => ({ role: message.role, excerpt: message.content.slice(0, 280) })),
    visibleBoardContent: workspace.board.elements.slice(-80).map((element: any) => ({
      type: element.type, x: Math.round(element.x || 0), y: Math.round(element.y || 0),
      text: typeof element.text === "string" ? element.text.slice(0, 180) : undefined
    })),
    localMemories: savedMemories.slice(0, 16).map((memory) => ({
      id: memory.id, category: memory.category, content: memory.content
    }))
  }), [workspace.title, workspace.chats, workspace.activeChatId, workspace.board.elements, workspace.messages, savedMemories]);

  const persistWorkspaceNow = useCallback((snapshot: WorkspaceData) => {
    try {
      const serialized = JSON.stringify(snapshot);
      if (serialized === lastPersistedWorkspaceRef.current) return;
      localStorage.setItem(WORKSPACE_KEY, serialized);
      lastPersistedWorkspaceRef.current = serialized;
      setStatus("Saved locally");
    } catch {
      setStatus("Storage full");
    }
  }, []);

  useEffect(() => {
    if (workspacePersistTimer.current !== null) window.clearTimeout(workspacePersistTimer.current);
    const timer = window.setTimeout(() => {
      workspacePersistTimer.current = null;
      persistWorkspaceNow(workspace);
    }, 900);
    workspacePersistTimer.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (workspacePersistTimer.current === timer) workspacePersistTimer.current = null;
    };
  }, [workspace, persistWorkspaceNow]);

  useEffect(() => {
    const flushWorkspace = () => {
      if (workspacePersistTimer.current !== null) window.clearTimeout(workspacePersistTimer.current);
      workspacePersistTimer.current = null;
      try {
        const serialized = JSON.stringify(workspaceRef.current);
        if (serialized !== lastPersistedWorkspaceRef.current) {
          localStorage.setItem(WORKSPACE_KEY, serialized);
          lastPersistedWorkspaceRef.current = serialized;
        }
      } catch { /* Keep the last successful local snapshot. */ }
    };
    window.addEventListener("pagehide", flushWorkspace);
    return () => window.removeEventListener("pagehide", flushWorkspace);
  }, []);

  useEffect(() => {
    try { localStorage.setItem(AUDIO_REPLIES_KEY, audioRepliesEnabled ? "on" : "off"); } catch { /* Optional preference. */ }
  }, [audioRepliesEnabled]);

  useEffect(() => {
    try {
      if (selectedModel) localStorage.setItem(MODEL_SELECTION_KEY, selectedModel);
      else localStorage.removeItem(MODEL_SELECTION_KEY);
    } catch { /* Model preference is optional when storage is disabled. */ }
  }, [selectedModel]);

  useEffect(() => {
    try {
      localStorage.setItem(BACKGROUND_KEY, backgroundMode);
    } catch {
      // Background preference is optional when storage is disabled.
    }
    apiRef.current?.updateScene({
      appState: { viewBackgroundColor: backgroundMode === "blank" ? "#ffffff" : "transparent" }
    });
  }, [backgroundMode]);

  useEffect(() => {
    const voice = new VoiceInputController({
      onTranscript: (text) => voicePromptRef.current(text),
      onInterim: setVoiceInterim,
      onActivity: (active) => {
        if (active && voiceActiveRef.current && voiceControllerRef.current?.isPlaybackActive) {
          // Barge-in: stop both the current model turn and its audio immediately.
          speechAbortRef.current?.abort();
          // Aborting the model stops future TTS chunks; closing the playback
          // context also stops audio buffers that have already been scheduled.
          const interruptedAudio = speechContextRef.current;
          speechContextRef.current = null;
          if (interruptedAudio && interruptedAudio.state !== "closed") {
            void interruptedAudio.close().catch(() => undefined);
          }
          window.speechSynthesis?.cancel();
          abortRef.current?.abort();
          setVoiceStatus("You interrupted Sir Vibe · listening");
          setSirMood("listening");
          return;
        }
        if (active) setVoiceStatus("Listening…");
        else setVoiceStatus("Listening for your next message");
        if (voiceActiveRef.current && !busyRef.current) setSirMood(active ? "listening" : "idle");
      },
      onStatus: (message) => setVoiceStatus(message),
      onError: (message) => {
        setNotice(message);
        setSirMood("confused");
      }
    });
    voiceControllerRef.current = voice;
    return () => {
      void voice.stop();
      speechAbortRef.current?.abort();
      window.speechSynthesis?.cancel();
      if (speechContextRef.current && speechContextRef.current.state !== "closed") void speechContextRef.current.close();
      phononRef.current?.dispose();
      voiceControllerRef.current = null;
    };
  }, []);

  useEffect(() => () => {
    void cameraProviderRef.current?.stop();
    cameraProviderRef.current = null;
  }, []);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!workspaceMenuRef.current?.contains(target)) setWorkspaceMenuOpen(false);
      if (!profileMenuRef.current?.contains(target)) setProfileOpen(false);
      if (!toolsMenuRef.current?.contains(target)) setToolsMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setWorkspaceMenuOpen(false);
        setProfileOpen(false);
        setToolsMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/config")
      .then((response) => response.json())
      .then((data) => {
        if (cancelled) return;
        llmConfiguredRef.current = Boolean(data.llmConfigured);
        llmConfigReadyRef.current = true;
        setLlmConfigured(llmConfiguredRef.current);
        setServerDefaultModel(typeof data.model === "string" ? data.model : "");
        setSttConfigured(Boolean(data.sttConfigured));
      })
      .catch(() => {
        if (!cancelled) {
          llmConfiguredRef.current = false;
          llmConfigReadyRef.current = true;
          setLlmConfigured(false);
        }
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!apiRef.current) return;
    apiRef.current.updateScene({
      elements: workspace.board.elements || [],
      appState: { ...(workspace.board.appState || {}), viewBackgroundColor: backgroundMode === "blank" ? "#ffffff" : "transparent" },
      files: workspace.board.files || {}
    });
    window.setTimeout(() => apiRef.current?.scrollToContent?.(workspace.board.elements || [], { fitToContent: true }), 80);
    lastCanvasChangeRef.current = JSON.stringify(workspace.board);
  }, [workspace.activeDrawingId, backgroundMode]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [workspace.messages, panel]);

  // Keep Sir Vibe in the corner unless the user chooses to move him.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const placeCompanion = () => {
      if (sirManuallyMovedRef.current) return;
      setSirPosition({ x: Math.max(8, stage.clientWidth - 151), y: Math.max(8, stage.clientHeight - 197) });
    };
    placeCompanion();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(placeCompanion) : null;
    observer?.observe(stage);
    window.addEventListener("resize", placeCompanion);
    return () => { observer?.disconnect(); window.removeEventListener("resize", placeCompanion); };
  }, []);

  const onCanvasReady = useCallback((api: CanvasApi | null) => {
    apiRef.current = api;
    if (api) {
      api.updateScene({ elements: workspace.board.elements || [],
        appState: { ...(workspace.board.appState || {}), viewBackgroundColor: backgroundMode === "blank" ? "#ffffff" : "transparent" },
        files: workspace.board.files || {} });
      if (pendingToolRef.current && api.setActiveTool) {
        const type = pendingToolRef.current;
        api.setActiveTool({ type, locked: !["selection", "hand", "eraser"].includes(type) });
        pendingToolRef.current = null;
      }
    }
  }, [workspace.activeDrawingId, workspace.board, backgroundMode]);

  const onCanvasChange = useCallback((elements: any[], appState: any, files: Record<string, any>) => {
    const nextTool = String(appState.activeTool?.type || "selection");
    setActiveTool((current) => current === nextTool ? current : nextTool);

    const safeAppState = {
      viewBackgroundColor: backgroundMode === "blank" ? "#ffffff" : "transparent",
      currentItemStrokeColor: appState.currentItemStrokeColor,
      currentItemBackgroundColor: appState.currentItemBackgroundColor,
      currentItemFillStyle: appState.currentItemFillStyle,
      currentItemStrokeWidth: appState.currentItemStrokeWidth,
      currentItemRoughness: appState.currentItemRoughness,
      currentItemOpacity: appState.currentItemOpacity,
      gridSize: appState.gridSize,
      scrollX: appState.scrollX,
      scrollY: appState.scrollY,
      zoom: appState.zoom
    };
    const nextBoard = { elements, appState: safeAppState, files };
    const signature = JSON.stringify(nextBoard);

    // Excalidraw may notify again after parent renders or updateScene; identical snapshots
    // must not schedule another workspace write and trigger a render cycle.
    if (signature === lastCanvasChangeRef.current) return;
    lastCanvasChangeRef.current = signature;

    if (persistTimer.current !== null) window.clearTimeout(persistTimer.current);
    persistTimer.current = window.setTimeout(() => {
      persistTimer.current = null;
      setWorkspace((previous) => {
        if (JSON.stringify(previous.board) === signature) return previous;
        const updatedAt = Date.now();
        const next = { ...previous, board: nextBoard, updatedAt };
        if (!next.activeDrawingId) return next;
        return {
          ...next,
          drawings: next.drawings.map((drawing) => drawing.id === next.activeDrawingId
            ? { ...drawing, board: nextBoard, messages: next.messages, history: next.history,
                chats: next.chats, activeChatId: next.activeChatId, updatedAt }
            : drawing)
        };
      });
    }, 450);
  }, [currentDrawingId, backgroundMode]);

  const addActivityMessage = (text: string) => {
    updateCurrent((current) => ({ ...current, messages: [...current.messages, { role: "assistant", content: text }], updatedAt: Date.now() }));
  };

  async function ensurePhonon(onSetupProgress?: (progress: number, cached: boolean) => void): Promise<PhononTtsEngine> {
    if (phononRef.current) return phononRef.current;
    if (phononLoadingRef.current) return phononLoadingRef.current;

    const loading = (async () => {
      const { PhononTTS } = await import("phonon-tts");
      const engine = await PhononTTS.load({
        model: "hf://gradium/phonon-31m-en",
        lang: "en",
        quant: "q8",
        cache: true,
        device: "auto",
        threads: "auto",
        onProgress: ({ loaded, total, cached }) => {
          const progress = typeof total === "number" && total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : (cached ? 100 : 0);
          onSetupProgress?.(progress, Boolean(cached));
          if (!voiceActiveRef.current && !onSetupProgress) return;
          if (cached) setVoiceStatus("Preparing Phonon voice · using cache");
          else if (typeof total === "number" && total > 0) setVoiceStatus("Loading Phonon voice · " + progress + "%");
        }
      });
      phononRef.current = engine;
      if (voiceActiveRef.current) setVoiceStatus("Phonon voice ready · listening");
      return engine;
    })();

    phononLoadingRef.current = loading;
    try {
      return await loading;
    } finally {
      if (phononLoadingRef.current === loading) phononLoadingRef.current = null;
    }
  }

  async function playPhononReply(
    engine: PhononTtsEngine,
    text: string,
    signal: AbortSignal,
    onPlaybackStart?: () => void
  ): Promise<void> {
    const audioContext = speechContextRef.current || new AudioContext({ sampleRate: engine.sampleRate });
    speechContextRef.current = audioContext;
    if (audioContext.state !== "running") await audioContext.resume();
    if (signal.aborted) return;

    let scheduledUntil = audioContext.currentTime + 0.025;
    let playingSources = 0;
    let streamEnded = false;
    let playbackStarted = false;
    let finishPlayback: () => void = () => undefined;
    const playbackDone = new Promise<void>((resolve) => { finishPlayback = resolve; });
    const checkPlaybackDone = () => {
      if (streamEnded && playingSources === 0) finishPlayback();
    };
    const abortPlayback = () => finishPlayback();
    signal.addEventListener("abort", abortPlayback, { once: true });

    const speech = engine.stream(splitSpeechText(text).join(" "), { signal });
    try {
      for await (const pcm of speech) {
        if (signal.aborted) break;
        if (!playbackStarted) {
          playbackStarted = true;
          onPlaybackStart?.();
        }
        const buffer = audioContext.createBuffer(1, pcm.length, engine.sampleRate);
        buffer.getChannelData(0).set(pcm);
        const source = audioContext.createBufferSource();
        source.buffer = buffer;
        source.connect(audioContext.destination);
        playingSources += 1;
        source.onended = () => {
          playingSources = Math.max(0, playingSources - 1);
          checkPlaybackDone();
        };
        const startAt = Math.max(scheduledUntil, audioContext.currentTime + 0.01);
        source.start(startAt);
        scheduledUntil = startAt + buffer.duration;
        setSirMood("speaking");
        setVoiceStatus("Sir Vibe is speaking · Phonon 31M");
      }
    } finally {
      streamEnded = true;
      checkPlaybackDone();
      signal.removeEventListener("abort", abortPlayback);
    }
    if (!signal.aborted) await playbackDone;
    await speech.done;
  }

  async function speakWithBrowserFallback(
    text: string,
    signal: AbortSignal,
    onPlaybackStart?: () => void
  ): Promise<void> {
    const synthesis = window.speechSynthesis;
    if (!synthesis) throw new Error("Phonon could not start and browser speech synthesis is unavailable.");
    synthesis.cancel();
    const availableVoices = synthesis.getVoices();
    const preferredVoice = availableVoices.find((item) => item.lang.toLowerCase() === "en-za") ||
      availableVoices.find((item) => item.lang.toLowerCase().startsWith("en-"));
    for (const chunk of splitSpeechText(text)) {
      if (signal.aborted) break;
      await new Promise<void>((resolve, reject) => {
        const utterance = new SpeechSynthesisUtterance(chunk);
        const finish = () => {
          signal.removeEventListener("abort", abort);
          resolve();
        };
        const abort = () => { synthesis.cancel(); finish(); };
        utterance.lang = "en-ZA";
        utterance.rate = 1;
        utterance.pitch = 1;
        if (preferredVoice) utterance.voice = preferredVoice;
        utterance.onstart = () => {
          onPlaybackStart?.();
          setSirMood("speaking");
        };
        utterance.onend = finish;
        utterance.onerror = (event) => {
          signal.removeEventListener("abort", abort);
          if (event.error === "canceled" || event.error === "interrupted") resolve();
          else reject(new Error("Browser speech playback failed: " + event.error));
        };
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
        else synthesis.speak(utterance);
      });
    }
  }

  async function speakVoiceReply(text: string): Promise<void> {
    if (!splitSpeechText(text).length) return;
    const voice = voiceControllerRef.current;
    const controller = new AbortController();
    speechAbortRef.current?.abort();
    speechAbortRef.current = controller;
    const microphoneWasActive = voiceActiveRef.current;
    window.speechSynthesis?.cancel();

    try {
      const engine = await ensurePhonon();
      if (controller.signal.aborted) return;
      // Only suppress ASR once audio is actually about to play. The microphone
      // remains live for VAD so a user can interrupt the spoken response.
      voice?.setPlaybackActive(true);
      await playPhononReply(engine, text, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      // Keep browser ASR paused during the fallback voice as well.
      voice?.setPlaybackActive(true);
      const audioContext = speechContextRef.current;
      speechContextRef.current = null;
      if (audioContext && audioContext.state !== "closed") void audioContext.close();
      setVoiceStatus("Phonon unavailable · using browser voice");
      try {
        await speakWithBrowserFallback(text, controller.signal);
      } catch (fallbackError) {
        throw new Error(fallbackError instanceof Error ? fallbackError.message
          : error instanceof Error ? error.message : "Speech output failed.");
      }
    } finally {
      if (speechAbortRef.current === controller) speechAbortRef.current = null;
      voice?.setPlaybackActive(false);
      if (microphoneWasActive && voiceActiveRef.current && !controller.signal.aborted) {
        setVoiceStatus("Listening · speak naturally");
      }
    }
  }


  async function playQueuedSpeechPhrase(
    text: string,
    signal: AbortSignal,
    onPlaybackStart: () => void
  ): Promise<void> {
    let phononPlaybackStarted = false;
    const markPlaybackStart = () => {
      if (phononPlaybackStarted) return;
      phononPlaybackStarted = true;
      onPlaybackStart();
    };

    try {
      const engine = await ensurePhonon();
      if (signal.aborted) return;
      await playPhononReply(engine, text, signal, markPlaybackStart);
      if (phononPlaybackStarted || signal.aborted) return;
      // If the model returned no audio frames, use the browser fallback.
      setVoiceStatus("Phonon returned no audio · using browser voice");
    } catch (error) {
      if (signal.aborted) return;
      // A partial Phonon stream must not be replayed from the beginning.
      if (phononPlaybackStarted) throw error;
      const audioContext = speechContextRef.current;
      speechContextRef.current = null;
      if (audioContext && audioContext.state !== "closed") void audioContext.close();
      setVoiceStatus("Phonon unavailable · using browser voice");
    }

    if (!signal.aborted) {
      try {
        await speakWithBrowserFallback(text, signal, markPlaybackStart);
      } catch (fallbackError) {
        throw new Error(fallbackError instanceof Error ? fallbackError.message
          : "Speech output failed.");
      }
    }
  }

  async function processPrompt(rawPrompt: string, fromVoice = false): Promise<void> {
    const prompt = rawPrompt.trim();
    if (!prompt || busyRef.current) return;
    if (modelDraft.trim() && !normalizeModelId(modelDraft)) {
      setNotice("Your OpenRouter model entry is incomplete or invalid. Correct it in Workspace Profile before sending this message.");
      setProfileOpen(true);
      return;
    }
    const turnStartedAt = performance.now();
    let timeToFirstTextMs: number | null = null;
    let timeToFirstAudioMs: number | null = null;
    let toolCallsExecuted = 0;
    let turnFailed = false;
    const api = apiRef.current;
    // Text chat is strictly text-only. It must never initialise or wait for TTS.
    const shouldSpeak = shouldSpeakForPrompt(
      workspaceMode,
      fromVoice,
      voiceActiveRef.current,
      audioRepliesEnabled
    );
    if (shouldSpeak) {
      try {
        const audioContext = speechContextRef.current || new AudioContext({ sampleRate: 24000 });
        speechContextRef.current = audioContext;
        if (audioContext.state !== "running") void audioContext.resume().catch(() => undefined);
      } catch { /* Browser speech synthesis remains available as a fallback. */ }
    }
    if (!fromVoice) setDraft("");
    if (!fromVoice && workspaceMode === "chat") setPanel("assistant");
    setBusy(true);
    busyRef.current = true;
    setSirMood("thinking");
    setSirMouthLevel(0);
    setNotice("");
    const controller = new AbortController();
    abortRef.current = controller;
    const history: LlmMessage[] = [
      ...workspace.history,
      { role: "user", content: prompt }
    ];
    const assistantMessageId = crypto.randomUUID();
    updateCurrent((session) => ({
      ...session,
      updatedAt: Date.now(),
      messages: [...session.messages, { role: "user", content: prompt }, { id: assistantMessageId, role: "assistant", content: "…" }],
      history
    }));

    if (!llmConfigReadyRef.current) {
      try {
        const configResponse = await fetch("/api/config", { cache: "no-store", signal: AbortSignal.timeout(5000) });
        const config = await configResponse.json();
        llmConfiguredRef.current = Boolean(config.llmConfigured);
        setLlmConfigured(llmConfiguredRef.current);
      } catch {
        llmConfiguredRef.current = false;
      }
      llmConfigReadyRef.current = true;
    }

    let completed = false;
    let spokenReply = "";
    let visibleAssistantText = "";
    let speechController: AbortController | null = null;
    let speechQueue: SpeechPhraseQueue | null = null;
    let phraseBuffer: PhraseBuffer | null = null;
    let speechPlaybackStarted = false;

    const enqueueSpeakablePhrases = (phrases: string[]) => {
      if (!speechQueue) return;
      for (const phrase of phrases) {
        for (const chunk of splitSpeechText(phrase)) speechQueue.enqueue(chunk);
      }
    };
    const queueSpeechDelta = (delta: string) => {
      if (phraseBuffer) enqueueSpeakablePhrases(phraseBuffer.push(delta));
    };

    try {
      if (!llmConfiguredRef.current && !selectedModel) {
        const isVisualRequest = /\b(draw|diagram|flowchart|mind map|concept map|visuali[sz]e|plot|graph|illustrate)\b|explain visually|solve visually|show me (?:a|an|the) (?:diagram|chart|graph|map)\b/i.test(prompt);
        if (api && isVisualRequest) {
          spokenReply = runLocalDemoAgent(prompt, api);
          history.push({ role: "assistant", content: spokenReply });
        updateCurrent((session) => ({
          ...session,
          messages: [
            ...session.messages.slice(0, -1),
            { role: "assistant", content: spokenReply }
          ],
          history,
          updatedAt: Date.now()
        }));
          setNotice("Local whiteboard demo · connect an AI model for open-ended chat");
          completed = true;
          if (shouldSpeak && spokenReply.trim()) {
            try {
              await speakVoiceReply(spokenReply);
            } catch (error) {
              setVoiceStatus("Speech playback unavailable");
              setNotice(error instanceof Error ? error.message : "Speech output failed.");
            }
          } else {
            setSirMood("happy");
          }
          return;
        }

        throw new Error(
          "AI chat is not configured on this deployment. Add OPENROUTER_API_KEY and a model variable (Primary_Decision_Model or LLM_Model) to this Vercel environment, then redeploy."
        );
      }

      if (shouldSpeak) {
        speechController = new AbortController();
        speechAbortRef.current?.abort();
        speechAbortRef.current = speechController;
        const speechSignal = speechController.signal;
        speechQueue = new SpeechPhraseQueue((phrase) =>
          playQueuedSpeechPhrase(phrase, speechSignal, () => {
            if (!speechPlaybackStarted) {
              speechPlaybackStarted = true;
              timeToFirstAudioMs = Math.round(performance.now() - turnStartedAt);
              voiceControllerRef.current?.setPlaybackActive(true);
            }
          })
        );
        // Shorter phrase boundaries let speech begin before the full answer arrives.
        phraseBuffer = new PhraseBuffer(18, 140);
      }

      for (let round = 0; round < 5; round += 1) {
        let responseText = "";
        let calls: ToolCall[] = [];
        await streamCompletion(history, controller.signal, (message) => {
          if (message.type === "delta" && typeof message.text === "string") {
            if (timeToFirstTextMs === null) timeToFirstTextMs = Math.round(performance.now() - turnStartedAt);
            responseText += message.text;
            visibleAssistantText += message.text;
            queueSpeechDelta(message.text);
            const renderedText = visibleAssistantText;
            updateCurrent((session) => ({
              ...session,
              messages: upsertStreamingAssistantMessage(session.messages, assistantMessageId, renderedText)
            }));
          }
          if (message.type === "tool_calls" && Array.isArray(message.calls)) {
            calls = message.calls as ToolCall[];
          }
          if (message.type === "error") throw new Error(message.message || "The model request failed.");
        }, workspaceContext, selectedModel);

        if (controller.signal.aborted) return;
        if (!calls.length) {
          if (responseText) {
            history.push({ role: "assistant", content: responseText });
            spokenReply = responseText;
          } else {
            const emptyReply = "I didn't receive any text or canvas action from the configured model. Please try again.";
            updateCurrent((session) => ({
              ...session,
              messages: upsertStreamingAssistantMessage(session.messages, assistantMessageId, emptyReply)
            }));
            history.push({ role: "assistant", content: emptyReply });
            spokenReply = emptyReply;
            queueSpeechDelta(emptyReply);
          }
          completed = true;
          break;
        }

        history.push({
          role: "assistant",
          content: responseText || null,
          tool_calls: calls.map((call) => ({
            id: call.id,
            type: "function",
            function: { name: call.name, arguments: call.arguments }
          }))
        });

        for (const call of calls) {
          toolCallsExecuted += 1;
          setNotice(call.name.startsWith("board_") ? "Working on the whiteboard…" : "Using " + call.name.replaceAll("_", " ") + "…");
          let result: unknown;
          try {
            const args = parseToolArguments(call.arguments);
            if (call.name === "memory_remember") {
              const saved = rememberMemory(localStorage, String(args.content || ""), String(args.category || "general"));
              setSavedMemories(listMemories(localStorage));
              result = { saved: true, storage: "this browser only", memory: saved };
            } else if (call.name === "memory_search") {
              result = { memories: searchMemories(localStorage, String(args.query || "")) };
            } else if (call.name === "memory_forget") {
              const query = String(args.query || "");
              const removed = query.trim().toLocaleLowerCase() === "all" ? clearMemories(localStorage) : forgetMemories(localStorage, query);
              setSavedMemories(listMemories(localStorage));
              result = { removed, remaining: listMemories(localStorage).length };
            } else {
              result = api
                ? executeCanvasTool(api, call)
                : { error: "The whiteboard is still connecting. Try the canvas action again in a moment." };
            }
          } catch (error) {
            result = { error: error instanceof Error ? error.message : "The requested operation failed." };
          }
          history.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify(result)
          });
        }

        updateCurrent((session) => ({
          ...session,
          history,
          updatedAt: Date.now()
        }));
      }

      if (!completed && !controller.signal.aborted) {
        history.push({ role: "user", content: "Continue from the tool results and briefly report what changed." });
        let responseText = "";
        await streamCompletion(history, controller.signal, (message) => {
          if (message.type === "delta" && typeof message.text === "string") {
            responseText += message.text;
            visibleAssistantText += message.text;
            queueSpeechDelta(message.text);
            const renderedText = visibleAssistantText;
            updateCurrent((session) => ({
              ...session,
              messages: upsertStreamingAssistantMessage(session.messages, assistantMessageId, renderedText),
              updatedAt: Date.now()
            }));
          }
          if (message.type === "error") throw new Error(message.message || "The model request failed.");
        }, workspaceContext, selectedModel);
        if (responseText) {
          // The streamed deltas already updated the visible assistant message.
          history.push({ role: "assistant", content: responseText });
          spokenReply = responseText;
        }
      }
      updateCurrent((session) => ({ ...session, history, updatedAt: Date.now() }));
      setNotice("");

      // Flush the final partial phrase, then wait for queued audio to finish.
      // Each earlier phrase has already been sent to Phonon while the LLM streamed.
      if (phraseBuffer && speechQueue) {
        enqueueSpeakablePhrases(phraseBuffer.flush());
        try {
          await speechQueue.finish();
        } catch (error) {
          if (!speechController?.signal.aborted) {
            setVoiceStatus("Speech playback unavailable");
            setNotice(error instanceof Error ? error.message : "Speech output failed.");
          }
        }
      }

      if (spokenReply.trim()) setSirMood("happy");
    } catch (error) {
      if (!controller.signal.aborted) {
        turnFailed = true;
        const message = error instanceof Error ? error.message : "Something went wrong.";
        setNotice(message);
        setSirMood("confused");
        updateCurrent((session) => {
          const targetIndex = session.messages.findIndex((item) => item.id === assistantMessageId);
          const next = [...session.messages];
          if (targetIndex < 0) {
            next.push({ role: "assistant", content: "I ran into a problem: " + message });
          } else if (next[targetIndex].content === "…") {
            next[targetIndex] = { ...next[targetIndex], content: "I ran into a problem: " + message };
          } else {
            next.push({ role: "assistant", content: "I ran into a problem: " + message });
          }
          return { ...session, messages: next, updatedAt: Date.now() };
        });
      }
    } finally {
      console.info("[esirvibe.turn]", JSON.stringify({
        outcome: controller.signal.aborted ? "aborted" : turnFailed ? "error" : "finished",
        durationMs: Math.round(performance.now() - turnStartedAt),
        timeToFirstTextMs,
        timeToFirstAudioMs,
        audioReplyRequested: shouldSpeak,
        voiceInput: fromVoice,
        toolCallsExecuted
      }));
      speechQueue?.cancel();

      // A stopped request may finish after the user has already started a new
      // turn. Only the owner of the current speech controller may reset audio.
      const ownsSpeechTurn = speechController !== null &&
        isCurrentTurn(speechAbortRef.current, speechController);
      if (speechController && ownsSpeechTurn) {
        if (!speechController.signal.aborted) speechController.abort();
        speechAbortRef.current = null;
        if (speechPlaybackStarted) {
          voiceControllerRef.current?.setPlaybackActive(false);
          if (voiceActiveRef.current) setVoiceStatus("Listening · speak naturally");
        }
      }

      // stopGeneration releases the UI immediately. A later finalizer from that
      // old request must not clear the next request's busy/abort state.
      if (isCurrentTurn(abortRef.current, controller)) {
        setBusy(false);
        busyRef.current = false;
        abortRef.current = null;
        setSirMood((current) =>
          current === "thinking" || current === "speaking"
            ? (voiceActiveRef.current ? "listening" : "idle")
            : current
        );
        const nextVoicePrompt = voiceQueueRef.current.shift();
        if (nextVoicePrompt && voiceActiveRef.current) {
          window.setTimeout(() => {
            if (voiceActiveRef.current && !busyRef.current) void processPrompt(nextVoicePrompt, true);
          }, 0);
        }
      }
    }
  }

  async function submitPrompt(event?: React.FormEvent) {
    event?.preventDefault();
    await processPrompt(draft, false);
  }

  function saveModelSelection() {
    const normalized = normalizeModelId(modelDraft);
    if (modelDraft.trim() && !normalized) {
      setModelFeedback("Enter a model ID like provider/model-name, or paste an OpenRouter model-page URL.");
      return;
    }
    setSelectedModel(normalized || "");
    setModelDraft(normalized || "");
    setModelFeedback(normalized
      ? "Model saved for this browser. New requests will use only this model."
      : "Using the server-configured default model.");
  }

  function useServerDefaultModel() {
    setSelectedModel("");
    setModelDraft("");
    setModelFeedback("Using the server-configured default model.");
  }

  function startNewChat() {
    if (busyRef.current) stopGeneration();
    const chat = createEmptyChat();
    updateCurrent((current) => ({
      ...current,
      chats: [chat, ...current.chats],
      activeChatId: chat.id,
      messages: [],
      history: [],
      updatedAt: Date.now()
    }));
    setDraft("");
    setPanel("assistant");
    setNotice("New chat started.");
  }

  function switchChat(chatId: string) {
    if (chatId === workspace.activeChatId) return;
    if (busyRef.current) stopGeneration();
    const chat = workspace.chats.find((item) => item.id === chatId);
    if (!chat) return;
    updateCurrent((current) => ({
      ...current,
      activeChatId: chat.id,
      messages: chat.messages,
      history: chat.history,
      updatedAt: Date.now()
    }));
    setDraft("");
    setNotice("");
  }

  async function prepareSirVibe() {
    if (setupBusy) return;
    setSetupBusy(true);
    setSetupProgress(0);
    setSetupError("");
    setSetupMessage("Preparing on-device speech recognition…");
    try {
      const voice = voiceControllerRef.current;
      if (!voice) throw new Error("Voice services are still starting. Close this window and try again.");
      await voice.prepare((progress) => {
        setSetupProgress(Math.round(progress * 0.6));
        setSetupMessage(progress >= 100 ? "Speech recognition downloaded" : "Downloading Moonshine speech model · " + progress + "%");
      });

      setSetupMessage("Preparing Sir Vibe’s voice…");
      await ensurePhonon((progress, cached) => {
        setSetupProgress(60 + Math.round(progress * 0.4));
        setSetupMessage(cached ? "Voice model is already cached" : "Downloading voice model · " + progress + "%");
      });


      setSetupProgress(100);
      setSetupMessage("Local voice models are ready.");
      setSetupOpen(false);
      setNotice("Local voice models are ready. Camera detection loads only when you turn the camera on.");
    } catch (error) {
      setSetupError(error instanceof Error ? error.message : "Setup could not finish. Please try again.");
    } finally {
      setSetupBusy(false);
    }
  }

  async function startVoice() {
    if (voiceActiveRef.current) return;
    const voice = voiceControllerRef.current;
    if (!voice) {
      setNotice("Voice services are still starting. Try again.");
      return;
    }
    try {
      setVoiceStatus("Requesting microphone permission…");
      setVoiceInterim("");
      voiceQueueRef.current = [];
      voiceActiveRef.current = true;
      setVoiceActive(true);
      setSirMood("listening");
      try {
        const audioContext = speechContextRef.current || new AudioContext({ sampleRate: 24000 });
        speechContextRef.current = audioContext;
        if (audioContext.state !== "running") void audioContext.resume().catch(() => undefined);
      } catch { /* Browser speech synthesis remains available as a fallback. */ }
      await voice.start("mediapipe", sttConfigured);
      if (!voiceActiveRef.current) return;
      void ensurePhonon().catch(() => {
        if (voiceActiveRef.current) setVoiceStatus("MediaPipe listening · browser voice fallback ready");
      });
      if (phononRef.current) setVoiceStatus("Listening · MediaPipe + Phonon ready");
    } catch (error) {
      voiceActiveRef.current = false;
      setVoiceActive(false);
      const failedAudioContext = speechContextRef.current;
      speechContextRef.current = null;
      if (failedAudioContext && failedAudioContext.state !== "closed") void failedAudioContext.close();
      setSirMood("confused");
      setVoiceStatus("Microphone unavailable");
      setNotice(error instanceof Error ? error.message : "Could not start the microphone.");
    }
  }

  async function stopVoice() {
    voiceActiveRef.current = false;
    setVoiceActive(false);
    voiceQueueRef.current = [];
    setVoiceInterim("");
    speechAbortRef.current?.abort();
    speechAbortRef.current = null;
    window.speechSynthesis?.cancel();
    const speechContext = speechContextRef.current;
    speechContextRef.current = null;
    if (speechContext && speechContext.state !== "closed") void speechContext.close();
    voiceControllerRef.current?.setPlaybackActive(false);
    await voiceControllerRef.current?.stop();
    setSirMouthLevel(0);
    setSirMood("idle");
    setVoiceStatus("Microphone off");
  }

  function changeWorkspaceMode(next: WorkspaceMode) {
    if (next === workspaceMode) return;
    setWorkspaceMode(next);
    if (next === "chat") {
      if (voiceActive) void stopVoice();
      setPanel("assistant");
      setDraft("");
    } else {
      setPanel(null);
      setDraft("");
    }
  }

  voicePromptRef.current = (text: string) => {
    if (!voiceActiveRef.current || !text.trim()) return;
    if (busyRef.current) {
      if (voiceQueueRef.current.length < 4) voiceQueueRef.current.push(text.trim());
      return;
    }
    void processPrompt(text, true);
  };

  function stopGeneration() {
    abortRef.current?.abort();
    speechAbortRef.current?.abort();
    speechAbortRef.current = null;
    window.speechSynthesis?.cancel();
    const speechContext = speechContextRef.current;
    speechContextRef.current = null;
    if (speechContext && speechContext.state !== "closed") void speechContext.close();
    voiceControllerRef.current?.setPlaybackActive(false);
    voiceQueueRef.current = [];
    if (voiceActiveRef.current) voiceControllerRef.current?.setMuted(false);
    updateCurrent((session) => {
      const messages = [...session.messages];
      const last = messages[messages.length - 1];
      if (last?.role === "assistant" && last.content === "…") {
        messages[messages.length - 1] = { role: "assistant", content: "Response stopped." };
      }
      return { ...session, messages, updatedAt: Date.now() };
    });
    setBusy(false);
    busyRef.current = false;
    setNotice("Stopped.");
  }

  function flushCurrentDrawing() {
    if (persistTimer.current) {
      window.clearTimeout(persistTimer.current);
      persistTimer.current = null;
    }
    const api = apiRef.current;
    if (!api) return;
    const liveBoard: BoardState = {
      elements: api.getSceneElements(),
      appState: {
        ...workspace.board.appState,
        viewBackgroundColor: backgroundMode === "blank" ? "#ffffff" : "transparent"
      },
      files: api.getFiles()
    };
    const updatedAt = Date.now();
    const currentId = workspace.activeDrawingId;
    lastCanvasChangeRef.current = JSON.stringify(liveBoard);
    setWorkspace((previous) => {
      const next = { ...previous, board: liveBoard, updatedAt };
      if (!currentId || previous.activeDrawingId !== currentId) return next;
      return {
        ...next,
        drawings: previous.drawings.map((drawing) => drawing.id === currentId
          ? { ...drawing, board: liveBoard, messages: previous.messages, history: previous.history,
              chats: previous.chats, activeChatId: previous.activeChatId, updatedAt }
          : drawing)
      };
    });
  }

  function newDrawing() {
    flushCurrentDrawing();
    if (busy) stopGeneration();
    const fresh = createEmptyWorkspace();
    setWorkspace((previous) => ({ ...fresh, drawings: previous.drawings }));
    setPanel(workspaceMode === "chat" ? "assistant" : null);
    setDrawingsOpen(false);
    setNotice("New drawing ready.");
    apiRef.current?.updateScene({
      elements: [], appState: { viewBackgroundColor: backgroundMode === "blank" ? "#ffffff" : "transparent" }, files: {}
    });
    lastCanvasChangeRef.current = "";
  }

  function saveDrawing() {
    // Cancel any older debounced snapshot; this save reads the live Excalidraw scene.
    if (persistTimer.current) {
      window.clearTimeout(persistTimer.current);
      persistTimer.current = null;
    }
    const id = workspace.activeDrawingId || crypto.randomUUID();
    const now = Date.now();
    const api = apiRef.current;
    const liveBoard: BoardState = api ? {
      elements: api.getSceneElements(),
      appState: { ...workspace.board.appState, viewBackgroundColor: backgroundMode === "blank" ? "#ffffff" : "transparent" },
      files: api.getFiles()
    } : workspace.board;
    const drawing: DrawingDocument = {
      id, title: workspace.title.trim() || "Untitled drawing",
      createdAt: workspace.createdAt || now, updatedAt: now,
      board: liveBoard, messages: workspace.messages, history: workspace.history,
      chats: workspace.chats, activeChatId: workspace.activeChatId
    };
    lastCanvasChangeRef.current = JSON.stringify(liveBoard);
    const nextWorkspace: WorkspaceData = {
      ...workspace, id, title: drawing.title, activeDrawingId: id, updatedAt: now, board: liveBoard,
      drawings: [drawing, ...workspace.drawings.filter((item) => item.id !== id)]
    };
    workspaceRef.current = nextWorkspace;
    setWorkspace(nextWorkspace);
    if (workspacePersistTimer.current !== null) window.clearTimeout(workspacePersistTimer.current);
    workspacePersistTimer.current = null;
    persistWorkspaceNow(nextWorkspace);
    setNotice("Drawing saved on this device.");
  }

  function openDrawing(id: string) {
    if (id !== workspace.activeDrawingId) flushCurrentDrawing();
    const drawing = workspace.drawings.find((item) => item.id === id);
    if (!drawing) return;
    const chats = restoreChatSessions(drawing.chats, drawing.messages, drawing.history);
    const activeChatId = drawing.activeChatId && chats.some((chat) => chat.id === drawing.activeChatId)
      ? drawing.activeChatId
      : chats[0]?.id || null;
    const activeChat = chats.find((chat) => chat.id === activeChatId);
    setWorkspace((previous) => ({
      ...previous, id: drawing.id, title: drawing.title, activeDrawingId: drawing.id,
      createdAt: drawing.createdAt, updatedAt: drawing.updatedAt,
      board: drawing.board, chats, activeChatId,
      messages: activeChat?.messages || [], history: activeChat?.history || []
    }));
    setDrawingsOpen(false);
    setPanel(workspaceMode === "chat" ? "assistant" : null);
    setNotice("Drawing opened.");
    lastCanvasChangeRef.current = "";
  }

  function beginRenameDrawing(drawing: DrawingDocument) {
    setRenamingDrawingId(drawing.id);
    setRenameDrawingTitle(drawing.title);
  }

  function cancelRenameDrawing() {
    setRenamingDrawingId(null);
    setRenameDrawingTitle("");
  }

  function commitRenameDrawing(id: string) {
    const title = renameDrawingTitle.trim();
    if (!title) {
      setNotice("A drawing name cannot be empty.");
      return;
    }
    const now = Date.now();
    setWorkspace((previous) => ({
      ...previous,
      title: previous.activeDrawingId === id ? title : previous.title,
      updatedAt: previous.activeDrawingId === id ? now : previous.updatedAt,
      drawings: previous.drawings.map((drawing) => drawing.id === id
        ? { ...drawing, title, updatedAt: now }
        : drawing)
    }));
    cancelRenameDrawing();
    setNotice("Drawing renamed.");
  }

  function deleteDrawing(id: string) {
    if (!window.confirm("Delete this saved drawing? This cannot be undone.")) return;
    if (id === workspace.activeDrawingId) flushCurrentDrawing();
    setWorkspace((previous) => {
      const drawings = previous.drawings.filter((drawing) => drawing.id !== id);
      if (previous.activeDrawingId !== id) return { ...previous, drawings };
      return { ...createEmptyWorkspace(), drawings };
    });
    setNotice("Drawing deleted.");
  }

  const activateCanvasTool = useCallback((type: string) => {
    const api = apiRef.current;
    if (!api?.setActiveTool) { pendingToolRef.current = type; setNotice("Connecting to the canvas tools…"); return; }
    try {
      api.setActiveTool({ type, locked: !["selection", "hand", "eraser"].includes(type) });
      setActiveTool(String(api.getAppState()?.activeTool?.type || type)); setNotice("");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not activate that canvas tool."); }
  }, []);

  const toolItems = [
    { type: "selection", label: "Select", icon: "cursor" },
    { type: "rectangle", label: "Rectangle", icon: "square" },
    { type: "diamond", label: "Diamond", icon: "diamond" },
    { type: "ellipse", label: "Ellipse", icon: "circle" },
    { type: "arrow", label: "Arrow", icon: "arrow" },
    { type: "line", label: "Line", icon: "line" },
    { type: "freedraw", label: "Draw", icon: "pen" },
    { type: "text", label: "Text", icon: "text" },
    { type: "image", label: "Insert image", icon: "image" },
    { type: "frame", label: "Frame", icon: "square" },
    { type: "eraser", label: "Eraser", icon: "eraser" },
    { type: "hand", label: "Pan", icon: "hand" }
  ];
  function moveSirVibes(next: { x: number; y: number }) {
    const stage = stageRef.current;
    if (!stage) return;
    sirManuallyMovedRef.current = true;
    setSirPosition({
      x: Math.max(8, Math.min(Math.max(8, stage.clientWidth - 143), next.x)),
      y: Math.max(8, Math.min(Math.max(8, stage.clientHeight - 189), next.y))
    });
  }

  function handleStagePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!sirPosition) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const pointerX = event.clientX - bounds.left;
    const pointerY = event.clientY - bounds.top;
    const nextX = Math.max(-1, Math.min(1, (pointerX - (sirPosition.x + 71.5)) / 112));
    const nextY = Math.max(-1, Math.min(1, (pointerY - (sirPosition.y + 104)) / 110));
    setSirGaze((current) =>
      Math.abs(current.x - nextX) < .035 && Math.abs(current.y - nextY) < .035
        ? current
        : { x: nextX, y: nextY }
    );
  }

  function handleStagePointerLeave() {
    setSirGaze({ x: 0, y: 0 });
  }

  function startChatDrag(event: React.PointerEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest("button")) return;
    const stage = stageRef.current;
    if (!stage) return;
    chatDragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: chatPosition.x, top: chatPosition.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveChatDrag(event: React.PointerEvent<HTMLDivElement>) {
    const start = chatDragRef.current;
    const stage = stageRef.current;
    if (!start || start.pointerId !== event.pointerId || !stage) return;
    const panelWidth = Math.min(360, Math.max(0, stage.clientWidth - 16));
    const panelHeight = Math.min(560, Math.max(0, stage.clientHeight - 24));
    setChatPosition({
      x: Math.max(8, Math.min(stage.clientWidth - panelWidth - 8, start.left + event.clientX - start.x)),
      y: Math.max(8, Math.min(stage.clientHeight - panelHeight - 8, start.top + event.clientY - start.y))
    });
  }

  function endChatDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (chatDragRef.current?.pointerId === event.pointerId) chatDragRef.current = null;
  }

  function toggleSirVoice() {
    if (voiceActiveRef.current) void stopVoice();
    else void startVoice();
  }

  return (
    <main className="workspace-shell">
      <header className="app-bar">
        <div className="brand-lockup">
          <div className="brand-mark">e</div>
          <span className="brand-name">eSir<span>Vibe</span></span>
        </div>

        <div className="header-toolbox" ref={toolsMenuRef}>
          <div className="header-toolbar" role="toolbar" aria-label="Whiteboard tools">
            {toolItems.map((tool) => (
              <button key={tool.type} type="button"
                className={activeTool === tool.type ? "canvas-tool active" : "canvas-tool"}
                title={tool.label} aria-label={tool.label} aria-pressed={activeTool === tool.type}
                onClick={() => { activateCanvasTool(tool.type); setToolsMenuOpen(false); }}>
                <Icon name={tool.icon}/>
              </button>
            ))}
          </div>
          <button className={toolsMenuOpen ? "tools-menu-toggle active" : "tools-menu-toggle"}
            type="button" onClick={() => setToolsMenuOpen((open) => !open)}
            aria-expanded={toolsMenuOpen} aria-haspopup="true">
            <Icon name="grid"/> <span>Tools</span> <Icon name="chevron"/>
          </button>
          {toolsMenuOpen && (
            <div className="tools-menu-popover" role="menu" aria-label="All whiteboard tools">
              <div className="popover-kicker">WHITEBOARD TOOLS</div>
              <div className="tools-menu-grid">
                {toolItems.map((tool) => (
                  <button key={tool.type} type="button"
                    className={activeTool === tool.type ? "tools-menu-item active" : "tools-menu-item"}
                    role="menuitem" onClick={() => { activateCanvasTool(tool.type); setToolsMenuOpen(false); }}>
                    <Icon name={tool.icon}/><span>{tool.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="header-controls">
          <div className="drawing-actions">
            <button className="drawing-action new-drawing-action" type="button" onClick={newDrawing}><Icon name="plus"/><span>New drawing</span></button>
            <button className="drawing-action" type="button" onClick={() => { setDrawingsOpen(true); setProfileOpen(false); setWorkspaceMenuOpen(false); }}><Icon name="file"/><span>Drawings</span><small>{workspace.drawings.length}</small></button>
            <button className="drawing-action save-drawing-action" type="button" onClick={saveDrawing}><Icon name="check"/><span>Save</span></button>
            <span className={"save-indicator " + (status === "Saving…" ? "saving" : status === "Storage full" ? "error" : "saved")}
              role="status" aria-live="polite" title={status}>
              <i/>
              <span>{status === "Saving…" ? "Saving" : status === "Storage full" ? "Storage full" : "Saved"}</span>
            </span>
          </div>
          <div className="workspace-menu-wrap" ref={workspaceMenuRef}>
            <button
              className={workspaceMenuOpen ? "workspace-mode-button active" : "workspace-mode-button"}
              onClick={() => { setWorkspaceMenuOpen((open) => !open); setProfileOpen(false); }}
              aria-expanded={workspaceMenuOpen}
              aria-haspopup="true"
            >
              <Icon name="palette"/>
              <span>Workspace mode</span>
              <Icon name="chevron"/>
            </button>
            {workspaceMenuOpen && (
              <div className="workspace-menu" role="menu">
                <div className="popover-kicker">WORKSPACE BACKGROUND</div>
                <div className="background-options">
                  <button className={backgroundMode === "grid" ? "background-option selected" : "background-option"} onClick={() => { setBackgroundMode("grid"); setWorkspaceMenuOpen(false); }}>
                    <span className="background-swatch swatch-grid"/>
                    <span><strong>Grid</strong><small>Fine square lines</small></span>
                    {backgroundMode === "grid" && <Icon name="check"/>}
                  </button>
                  <button className={backgroundMode === "dots" ? "background-option selected" : "background-option"} onClick={() => { setBackgroundMode("dots"); setWorkspaceMenuOpen(false); }}>
                    <span className="background-swatch swatch-dots"/>
                    <span><strong>Dots</strong><small>Subtle dotted canvas</small></span>
                    {backgroundMode === "dots" && <Icon name="check"/>}
                  </button>
                  <button className={backgroundMode === "blank" ? "background-option selected" : "background-option"} onClick={() => { setBackgroundMode("blank"); setWorkspaceMenuOpen(false); }}>
                    <span className="background-swatch swatch-blank"/>
                    <span><strong>Blank</strong><small>Clean white background</small></span>
                    {backgroundMode === "blank" && <Icon name="check"/>}
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            className={cameraActive ? "camera-presence-button active" : "camera-presence-button"}
            type="button"
            onClick={() => void (async () => {
              let camera = cameraProviderRef.current;
              if (!camera) {
                const video = cameraVideoRef.current;
                if (!video) {
                  setNotice("The camera preview is not ready yet.");
                  return;
                }
                try {
                  const { CameraPresenceProvider: Provider } = await import("./camera");
                  camera = new Provider(video, setFaceCount, setCameraStatus);
                  cameraProviderRef.current = camera;
                } catch (error) {
                  setNotice(error instanceof Error ? error.message : "MediaPipe could not be loaded.");
                  return;
                }
              }
              if (cameraActive) {
                await camera.stop();
                setCameraActive(false);
                return;
              }
              try {
                setNotice("Starting MediaPipe face detection…");
                await camera.start();
                setCameraActive(true);
                setNotice("");
              } catch (error) {
                setCameraActive(false);
                setNotice(error instanceof Error ? error.message : "Camera permission was not granted.");
              }
            })()}
            aria-pressed={cameraActive}
            title={cameraActive ? "Turn MediaPipe face detection off" : "Turn MediaPipe face detection on"}
          >
            <Icon name="camera"/>
            <span>{cameraActive ? (faceCount > 0 ? "Present" : "Camera on") : "Presence"}</span>
          </button>

          <div className="mode-switch" role="group" aria-label="Workspace interaction mode">
            <button className={workspaceMode === "chat" ? "mode-option active" : "mode-option"} onClick={() => changeWorkspaceMode("chat")}>
              <Icon name="message"/> <span>Chat</span>
            </button>
            <button className={workspaceMode === "voice" ? "mode-option active" : "mode-option"} onClick={() => changeWorkspaceMode("voice")}>
              <Icon name="mic"/> <span>Voice</span>
            </button>
          </div>

          <div className="profile-wrap" ref={profileMenuRef}>
            <button
              className="profile-button"
              onClick={() => { setProfileOpen((open) => !open); setWorkspaceMenuOpen(false); }}
              aria-label="Open profile and settings"
              aria-expanded={profileOpen}
            >
              <Icon name="user"/>
            </button>
            {profileOpen && (
              <div className="profile-popover">
                <div className="profile-popover-head">
                  <span className="profile-avatar-large"><Icon name="user"/></span>
                  <span><strong>Workspace profile</strong><small>Personal preferences</small></span>
                  <button className="close-panel" onClick={() => setProfileOpen(false)} aria-label="Close profile"><Icon name="close"/></button>
                </div>
                
                  <div className="settings-content profile-settings">
                    <div className="settings-card">
                      <div className="setting-section-title">AI CONFIGURATION</div>
                      <p className="privacy-description">Choose a model directly from OpenRouter without changing Vercel settings. Paste its model ID or model-page URL.</p>
                      <div className="setting-row"><span>Chat service</span><strong>{llmConfigured ? "Ready" : "Not configured"}</strong></div>
                      <label className="setting-label" htmlFor="openrouter-model-id">OpenRouter model ID or URL</label>
                      <input
                        id="openrouter-model-id"
                        className="model-search"
                        type="text"
                        value={modelDraft}
                        onChange={(event) => {
                          const value = event.target.value;
                          const normalized = normalizeModelId(value);
                          setModelDraft(value);
                          // Apply a complete pasted model ID or OpenRouter URL immediately.
                          // An incomplete/invalid edit clears the prior selection rather than
                          // quietly continuing to send the old model.
                          setSelectedModel(normalized || "");
                          setModelFeedback(normalized
                            ? "Selected for new requests. The server will use this model only."
                            : value.trim() ? "Finish entering a valid OpenRouter model ID or URL." : "Using the server default until a model is selected.");
                        }}
                        placeholder="z-ai/glm-5.3:free"
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <div className="model-picker-actions">
                        <button type="button" className="test-model-connection" onClick={saveModelSelection}>Use model</button>
                        <button type="button" className="model-picker-reset" onClick={useServerDefaultModel}>Server default</button>
                      </div>
                      <p className="model-footnote">
                        Active: <strong>{selectedModel || serverDefaultModel || (llmConfigured ? "Server default" : "Not configured")}</strong>.
                        {selectedModel
                          ? " This browser selection is exclusive; eSirVibe will not silently switch to an older Vercel model if it fails."
                          : " Server defaults and their configured fallbacks are active."}
                        Your OpenRouter API key stays on the server.
                      </p>
                      {modelFeedback && <p className="model-test-status" role="status">{modelFeedback}</p>}
                      <div className="setting-row"><span>Voice output</span><strong>Phonon 31M · local</strong></div>
                    </div>
                    <div className="settings-card">
                      <div className="setting-section-title">WORKSPACE</div>
                      <div className="setting-row"><span>Default interaction</span><strong>Chat</strong></div>
                      <div className="setting-row"><span>Background</span><strong>{backgroundMode[0].toUpperCase() + backgroundMode.slice(1)}</strong></div>
                      <div className="setting-row"><span>Autosave</span><strong>After you pause · this browser</strong></div>
                    </div>
                    <div className="settings-card">
                      <div className="setting-section-title">LOCAL MODELS</div>
                      <p className="privacy-description">Prepare or refresh speech recognition and voice models. The face detector loads only when you turn the camera on.</p>
                      <button type="button" className="setup-again-button" onClick={() => { setProfileOpen(false); setSetupOpen(true); setSetupError(""); }}>
                        <Icon name="download"/> Prepare local models
                      </button>
                    </div>
                    <div className="settings-card">
                      <div className="setting-section-title">ON-DEVICE MEMORY</div>
                      <div className="setting-row"><span>Saved memories</span><strong>{savedMemories.length} · this browser</strong></div>
                      <p className="privacy-description">The assistant saves a memory only when you explicitly ask. These records do not sync to another device.</p>
                      {savedMemories.slice(0, 6).map((memory) => (
                        <div className="setting-row" key={memory.id}>
                          <span>{memory.content}</span>
                          <button type="button" className="setup-again-button" onClick={() => {
                            forgetMemories(localStorage, memory.id);
                            setSavedMemories(listMemories(localStorage));
                          }}>Remove</button>
                        </div>
                      ))}
                      {savedMemories.length > 0 && (
                        <button type="button" className="setup-again-button" onClick={() => {
                          clearMemories(localStorage);
                          setSavedMemories([]);
                        }}>Clear all memories</button>
                      )}
                    </div>
                    <div className="settings-card">
                      <div className="setting-section-title">PRIVACY</div>
                      <p className="privacy-description">Model credentials stay on the server. Phonon voice output runs on this device after its first model download. Drawings and chats are saved in this browser.</p>
                    </div>
                  </div>

              </div>
            )}
          </div>
        </div>
      </header>

      <section className="work-area">
        <div
          ref={stageRef}
          className={"board-stage background-" + backgroundMode}
          onPointerMove={handleStagePointerMove}
          onPointerLeave={handleStagePointerLeave}
        >
          <div className="board-canvas">
            <ExcalidrawCanvas
              excalidrawAPI={onCanvasReady}
              onChange={onCanvasChange}
              theme="light"
              langCode="en"
              name="eSirVibe Workspace"
              UIOptions={{
                welcomeScreen: false,
                canvasActions: {
                  changeViewBackgroundColor: false,
                  clearCanvas: false,
                  export: false,
                  loadScene: false,
                  saveToActiveFile: false,
                  saveAsImage: false,
                  toggleTheme: false
                },
                tools: { image: true }
              }}
              initialData={{
                elements: workspace.board.elements || [],
                appState: {
                  ...(workspace.board.appState || {}),
                  viewBackgroundColor: backgroundMode === "blank" ? "#ffffff" : "transparent"
                },
                files: workspace.board.files || {}
              }}
            />
          </div>

          <video
            ref={cameraVideoRef}
            className={cameraActive ? "presence-camera-preview visible" : "presence-camera-preview"}
            autoPlay
            muted
            playsInline
            aria-label="Local camera preview for MediaPipe face detection"
          />
          {cameraActive && (
            <div className="presence-camera-status">
              <span className="context-dot"/>
              {faceCount > 0 ? (faceCount === 1 ? "Face detected" : faceCount + " faces detected") : cameraStatus}
            </div>
          )}

          <SirVibes
            mood={sirMood}
            voiceActive={voiceActive}
            voiceLevel={sirMouthLevel}
            gaze={sirGaze}
            position={sirPosition || { x: 20, y: 180 }}
            onMove={moveSirVibes}
            onTalkToggle={toggleSirVoice}
          />

          {workspaceMode === "voice" && (
            <div className="voice-dock">
              <button className={voiceActive ? "voice-action active" : "voice-action"} onClick={() => voiceActive ? void stopVoice() : void startVoice()} aria-label={voiceActive ? "Stop voice mode" : "Start voice mode"}>
                {voiceActive ? <Icon name="stop"/> : <Icon name="mic"/>}
              </button>
              <span className="voice-dock-copy">
                <strong>{voiceActive ? voiceStatus : "Voice mode"}</strong>
                <small>{voiceInterim || (voiceActive ? "Speak naturally · interrupt whenever" : "Tap the microphone to start talking")}</small>
              </span>
              <button
                type="button"
                className="voice-stop"
                onClick={() => setPanel((current) => current === "assistant" ? null : "assistant")}
                aria-expanded={panel === "assistant"}
                aria-controls="sir-vibe-conversation"
              >{panel === "assistant" ? "Hide transcript" : "Transcript"}</button>
              {busy && <button type="button" className="voice-stop" onClick={stopGeneration}>Stop response</button>}
            </div>
          )}

          {panel === "assistant" && (
            <aside id="sir-vibe-conversation" className="side-panel floating-chat-card" style={{ left: chatPosition.x, top: chatPosition.y }}>
              <div className="side-panel-header chat-card-drag-handle"
                onPointerDown={startChatDrag} onPointerMove={moveChatDrag}
                onPointerUp={endChatDrag} onPointerCancel={endChatDrag}>
                <div>
                  <div className="panel-kicker">YOUR VISUAL LEARNING COMPANION</div>
                  <h2>Sir Vibe</h2>
                </div>
                <button className="close-panel" onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => setPanel(null)} aria-label="Close chat panel"><Icon name="close"/></button>
              </div>
              <div className="chat-session-layout">
                <aside className="chat-sessions-pane" aria-label="Chat history">
                  <div className="chat-sessions-heading">
                    <span>YOUR CHATS</span>
                    <button type="button" onClick={startNewChat}><Icon name="plus"/> New</button>
                  </div>
                  <div className="chat-session-list">
                    {workspace.chats.slice().sort((a, b) => b.updatedAt - a.updatedAt).map((chat) => {
                      const preview = chat.messages[chat.messages.length - 1]?.content || "Start a conversation";
                      const isActive = chat.id === workspace.activeChatId;
                      return (
                        <button
                          type="button"
                          key={chat.id}
                          className={"chat-session-item" + (isActive ? " active" : "")}
                          onClick={() => switchChat(chat.id)}
                          aria-current={isActive ? "page" : undefined}
                        >
                          <span className="chat-session-icon"><Icon name="message"/></span>
                          <span className="chat-session-copy">
                            <strong>{chat.title || "New chat"}</strong>
                            <small>{preview}</small>
                          </span>
                          {isActive && <i className="chat-session-active-dot"/>}
                        </button>
                      );
                    })}
                  </div>
                </aside>
                <section className="chat-conversation-pane" aria-label="Active conversation">
                  <div className="chat-current-heading">
                    <div>
                      <span>ACTIVE CONVERSATION</span>
                      <strong>{workspace.chats.find((chat) => chat.id === workspace.activeChatId)?.title || "New chat"}</strong>
                    </div>
                    <div className="chat-heading-actions">
                      <small>{workspace.messages.length} {workspace.messages.length === 1 ? "message" : "messages"}</small>
                      <button type="button" className={audioRepliesEnabled ? "chat-audio-toggle active" : "chat-audio-toggle"}
                        onClick={() => setAudioRepliesEnabled((enabled) => !enabled)}
                        aria-pressed={audioRepliesEnabled}
                        title={audioRepliesEnabled ? "Turn spoken replies off" : "Turn spoken replies on"}>
                        <Icon name={audioRepliesEnabled ? "volume" : "volumeOff"}/>
                        <span>{audioRepliesEnabled ? "Voice on" : "Voice off"}</span>
                      </button>
                    </div>
                  </div>
                  <div className="chat-feed">
                    {(workspace.messages || []).length === 0 && (
                      <div className="empty-chat">
                        <span className="empty-icon"><Icon name="board"/></span>
                        <strong>Think out loud.</strong>
                        <p>Ask a question, work through a maths problem, or ask Sir Vibe to draw an explanation on the canvas.</p>
                        <div className="suggestion-list">
                          <button type="button" onClick={() => setDraft("Draw a simple flowchart showing how an AI voice assistant works.")}>Draw an AI voice assistant <Icon name="arrow"/></button>
                          <button type="button" onClick={() => setDraft("Teach me the quadratic formula step by step and draw the working.")}>Work through a maths problem <Icon name="arrow"/></button>
                          <button type="button" onClick={() => setDraft("Explain photosynthesis with a labelled diagram.")}>Explain a topic visually <Icon name="arrow"/></button>
                        </div>
                      </div>
                    )}
                    {(workspace.messages || []).map((message: DisplayMessage, index: number) => (
                      <div className={"chat-message " + (message.role === "user" ? "from-user" : "from-assistant")} key={index}>
                        <div className="message-role">{message.role === "user" ? "YOU" : "eSirVibe"}</div>
                        <div className="message-text">{message.content}</div>
                      </div>
                    ))}
                    {busy && <div className="thinking-indicator"><span/><span/><span/> Working on it</div>}
                    <div ref={messagesEndRef}/>
                  </div>
                  <form className="quick-prompt chat-card-composer" onSubmit={submitPrompt}>
                    <div className="prompt-mark"><Icon name="spark"/></div>
                    <input value={draft} onChange={(event) => setDraft(event.target.value)}
                      placeholder="Ask, solve, explain or draw…" aria-label="Ask Sir Vibe" disabled={busy}/>
                    {busy ? (
                      <button type="button" className="prompt-stop" onClick={stopGeneration}>Stop</button>
                    ) : (
                      <button type="submit" className="prompt-send" disabled={!draft.trim()} aria-label="Send to assistant"><Icon name="send"/></button>
                    )}
                  </form>
                </section>
              </div>
            </aside>
          )}

          {notice && <div className="toast-notice" role="status">{notice}</div>}
        </div>


      </section>
      {drawingsOpen && (
        <div className="drawings-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDrawingsOpen(false); }}>
          <section className="drawings-modal" role="dialog" aria-modal="true" aria-labelledby="drawings-modal-title">
            <header className="drawings-modal-header">
              <div>
                <span className="panel-kicker">YOUR WORKSPACE</span>
                <h2 id="drawings-modal-title">Saved drawings</h2>
                <p>Open a drawing to continue working. Changes are saved automatically once a drawing is saved.</p>
              </div>
              <button className="close-panel" onClick={() => setDrawingsOpen(false)} aria-label="Close saved drawings"><Icon name="close"/></button>
            </header>
            <div className="drawings-modal-actions">
              <button className="new-drawing-action" onClick={newDrawing}><Icon name="plus"/> New drawing</button>
              <span>{workspace.drawings.length} saved {workspace.drawings.length === 1 ? "drawing" : "drawings"}</span>
            </div>
            <div className="drawings-list">
              {workspace.drawings.length === 0 ? (
                <div className="drawings-empty">
                  <span className="empty-icon"><Icon name="file"/></span>
                  <strong>No saved drawings yet</strong>
                  <p>Create something on the canvas, then press Save to keep it here.</p>
                </div>
              ) : workspace.drawings.slice().sort((a, b) => b.updatedAt - a.updatedAt).map((drawing) => {
                const isRenaming = renamingDrawingId === drawing.id;
                return (
                  <article className={"drawing-card" + (drawing.id === workspace.activeDrawingId ? " active" : "")} key={drawing.id}>
                    <div className="drawing-card-open">
                      <span className="drawing-card-icon"><Icon name="board"/></span>
                      <span className="drawing-card-copy">
                        {isRenaming ? (
                          <input className="drawing-rename-input" value={renameDrawingTitle}
                            onChange={(event) => setRenameDrawingTitle(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") { event.preventDefault(); commitRenameDrawing(drawing.id); }
                              if (event.key === "Escape") cancelRenameDrawing();
                            }}
                            aria-label="New drawing name" autoFocus/>
                        ) : (
                          <button className="drawing-title-open" onClick={() => openDrawing(drawing.id)}>
                            {drawing.title || "Untitled drawing"}
                          </button>
                        )}
                        <small>{drawing.board?.elements?.length || 0} objects · Edited {new Date(drawing.updatedAt).toLocaleString()}</small>
                      </span>
                      {!isRenaming && (
                        <button className="drawing-open-label" onClick={() => openDrawing(drawing.id)}>
                          {drawing.id === workspace.activeDrawingId ? "OPEN" : "OPEN DRAWING"}
                        </button>
                      )}
                    </div>
                    <div className="drawing-card-actions">
                      {isRenaming ? (
                        <>
                          <button className="drawing-rename-save" onClick={() => commitRenameDrawing(drawing.id)}
                            aria-label="Save drawing name" title="Save name"><Icon name="check"/></button>
                          <button className="drawing-rename-cancel" onClick={cancelRenameDrawing}
                            aria-label="Cancel rename" title="Cancel"><Icon name="close"/></button>
                        </>
                      ) : (
                        <button className="drawing-rename" onClick={() => beginRenameDrawing(drawing)}
                          aria-label={"Rename " + drawing.title} title="Rename drawing"><Icon name="pen"/></button>
                      )}
                      <button className="drawing-delete" onClick={() => deleteDrawing(drawing.id)}
                        aria-label={"Delete " + drawing.title} title="Delete drawing"><Icon name="trash"/></button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {setupOpen && (
        <div className="sirvibe-setup-backdrop" role="presentation">
          <section className="sirvibe-setup-modal" role="dialog" aria-modal="true" aria-labelledby="sirvibe-setup-title">
            <div className="sirvibe-setup-brand">
              <span className="sirvibe-setup-mark">e</span>
              <span>eSir<span>Vibe</span></span>
            </div>
            <div className="sirvibe-setup-kicker">OPTIONAL VOICE SETUP</div>
            <h2 id="sirvibe-setup-title">Prepare local voice</h2>
            <p className="sirvibe-setup-description">
              You can start chatting without downloading anything here. Prepare speech recognition and Sir Vibe’s voice now to cache them on this device. Camera detection stays off until you enable the camera.
            </p>
            <div className="sirvibe-setup-steps">
              <div className="sirvibe-setup-step">
                <span className="setup-step-icon"><Icon name="mic"/></span>
                <span><strong>Speech recognition</strong><small>MediaPipe + Moonshine Tiny · about 30 MB · English</small></span>
                <i/>
              </div>
              <div className="sirvibe-setup-step">
                <span className="setup-step-icon"><Icon name="volume"/></span>
                <span><strong>Sir Vibe’s voice</strong><small>Phonon 31M · downloaded and played locally</small></span>
                <i/>
              </div>
            </div>
            {setupBusy && (
              <div className="sirvibe-setup-progress" aria-live="polite">
                <div className="setup-progress-label"><span>{setupMessage}</span><strong>{setupProgress}%</strong></div>
                <div className="setup-progress-track"><span style={{ width: setupProgress + "%" }}/></div>
              </div>
            )}
            {setupError && <p className="sirvibe-setup-error" role="alert">{setupError}</p>}
            <button type="button" className="sirvibe-setup-start" onClick={() => void prepareSirVibe()} disabled={setupBusy}>
              {setupBusy ? "Preparing voice models…" : setupError ? "Retry setup" : "Download voice models"}
              {!setupBusy && <Icon name="arrow"/>}
            </button>
            <button type="button" className="sirvibe-setup-later" onClick={() => setSetupOpen(false)} disabled={setupBusy}>
              Not now
            </button>
            <p className="sirvibe-setup-footnote">
              No microphone or camera permission is requested here. The speech and voice models run locally; the camera detector is downloaded only when you enable camera presence.
            </p>
          </section>
        </div>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
