import * as React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Excalidraw, convertToExcalidrawElements } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import "./workspace.css";
import { AudioPlaybackController } from "./audio-playback";
import type { KokoroSpeechProvider } from "./tts/kokoro";
import { VoiceInputController } from "./voice-input";
import { SirVibes, type SirVibesMood } from "./sir-vibes";
import type { CameraPresenceProvider } from "./camera";

type CanvasApi = {
  getSceneElements: () => any[];
  getAppState: () => any;
  getFiles: () => Record<string, any>;
  updateScene: (data: any) => void;
  scrollToContent?: (elements?: any[], options?: any) => void;
  setActiveTool?: (tool: { type: string; locked?: boolean }) => void;
};

type DisplayMessage = { role: "user" | "assistant"; content: string };
type LlmMessage = {
  role: "user" | "assistant" | "tool";
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }>;
};
type NodeKind = "project" | "chat" | "learning";
type Session = {
  id: string; title: string; kind: NodeKind; updatedAt: number;
  x: number; y: number; hidden: boolean; groupId: string | null; connections: string[];
  messages: DisplayMessage[]; history: LlmMessage[];
};
type WorkspaceData = {
  id: string; activeNodeId: string; nodes: Session[];
  board: { elements: any[]; appState: Record<string, any>; files: Record<string, any> };
};
type OpenRouterModel = {
  id: string;
  name: string;
  contextLength?: number | null;
  promptPrice?: string | null;
  completionPrice?: string | null;
};
type ToolCall = { id: string; name: string; arguments: string };

const SESSION_KEY = "talktome.workspace.sessions.v1";
const WORKSPACE_KEY = "talktome.workspace.graph.v1";
const MODEL_KEY = "talktome.workspace.model.v1";
const BACKGROUND_KEY = "talktome.workspace.background.v1";

type WorkspaceMode = "voice" | "chat";
type BackgroundMode = "grid" | "dots" | "blank";

function readBackgroundPreference(): BackgroundMode {
  try {
    const saved = localStorage.getItem(BACKGROUND_KEY);
    return saved === "grid" || saved === "blank" || saved === "dots" ? saved : "grid";
  } catch {
    return "grid";
  }
}
const ExcalidrawCanvas = Excalidraw as React.ComponentType<any>;

function makeSession(title = "New chat", kind: NodeKind = "chat", x = 160, y = 160): Session {
  return { id: crypto.randomUUID(), title, kind, updatedAt: Date.now(), x, y, hidden: false, groupId: null, connections: [], messages: [], history: [] };
}
function loadWorkspace(): WorkspaceData {
  try {
    const saved = JSON.parse(localStorage.getItem(WORKSPACE_KEY) || "null");
    if (saved && Array.isArray(saved.nodes) && saved.board) {
      const nodes = saved.nodes.map((item: Partial<Session>, index: number) => ({
        ...makeSession(item.title || `Node ${index + 1}`, item.kind === "project" || item.kind === "learning" ? item.kind : "chat"),
        ...item,
        kind: item.kind === "project" || item.kind === "learning" ? item.kind : "chat",
        x: Number.isFinite(item.x) ? Number(item.x) : 160 + (index % 3) * 340,
        y: Number.isFinite(item.y) ? Number(item.y) : 150 + Math.floor(index / 3) * 230,
        hidden: Boolean(item.hidden), groupId: typeof item.groupId === "string" ? item.groupId : null,
        connections: Array.isArray(item.connections) ? item.connections : [],
        messages: Array.isArray(item.messages) ? item.messages : [], history: Array.isArray(item.history) ? item.history : []
      })) as Session[];
      const first = nodes[0] || makeSession("Start here");
      return {
        id: saved.id || crypto.randomUUID(),
        activeNodeId: nodes.some((node) => node.id === saved.activeNodeId) ? saved.activeNodeId : first.id,
        nodes: nodes.length ? nodes : [first],
        board: { elements: Array.isArray(saved.board.elements) ? saved.board.elements : [], appState: saved.board.appState || {}, files: saved.board.files || {} }
      };
    }
    const legacy = JSON.parse(localStorage.getItem(SESSION_KEY) || "[]");
    if (Array.isArray(legacy) && legacy.length) {
      const nodes = legacy.map((item: any, index: number) => {
        const title = item.title && !String(item.title).startsWith("Untitled") ? item.title : (index ? `Conversation ${index + 1}` : "Start here");
        const node = makeSession(title, "chat", 150 + (index % 3) * 360, 150 + Math.floor(index / 3) * 250);
        node.id = item.id || node.id; node.updatedAt = Number(item.updatedAt) || Date.now();
        node.messages = Array.isArray(item.messages) ? item.messages : []; node.history = Array.isArray(item.history) ? item.history : [];
        return node;
      });
      const elements = legacy.flatMap((item: any, index: number) => (item.elements || []).map((element: any) => ({
        ...element, x: (Number(element.x) || 0) + (index % 3) * 900, y: (Number(element.y) || 0) + Math.floor(index / 3) * 700
      })));
      const files = Object.assign({}, ...legacy.map((item: any) => item.files || {}));
      return { id: crypto.randomUUID(), activeNodeId: nodes[0].id, nodes, board: { elements, appState: legacy[0]?.appState || {}, files } };
    }
  } catch { /* recover with an empty workspace */ }
  const node = makeSession("Start here", "chat", 180, 160);
  return { id: crypto.randomUUID(), activeNodeId: node.id, nodes: [node], board: { elements: [], appState: {}, files: {} } };
}

function readModelPreference(): string {
  try {
    return localStorage.getItem(MODEL_KEY) || "";
  } catch {
    return "";
  }
}

function Icon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    spark: <><path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Z"/><path d="m19 14 .9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14Z"/></>,
    layers: <><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 16 9 5 9-5"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.8 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.8-1l-1.7.7-1.4-2.4 1.4-1.1a7 7 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.8-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.8 1l1.7-.7 1.4 2.4-1.4 1.1a7 7 0 0 1 0 2Z"/></>,
    message: <><path d="M21 11.5a8.4 8.4 0 0 1-9 8.5 9.4 9.4 0 0 1-4-.9L3 21l1.9-4.4A8.2 8.2 0 0 1 3 11.5 8.4 8.4 0 0 1 12 3a8.4 8.4 0 0 1 9 8.5Z"/><path d="M8 12h8M8 8h5"/></>,
    plus: <><path d="M12 5v14M5 12h14"/></>,
    download: <><path d="M12 3v12m-5-5 5 5 5-5"/><path d="M4 19v2h16v-2"/></>,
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
        elements: current.slice(0, 80).map((element: any) => ({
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
  const wantsVisual = /\b(draw|diagram|flowchart|visuali[sz]e|map|show me|teach me|explain)\b/.test(query);

  if (!wantsVisual) {
    return "I'm here. The whiteboard and Sir Vibe are running in local demo mode, so you can explore the workspace without connecting an AI provider. Try asking me to draw a flowchart, explain a concept visually, or map out an idea. Your board and conversations save in this browser.";
  }

  let title = "A simple learning map";
  let labels = ["Your question", "The key idea", "A worked example", "Try it yourself", "Check what you understand"];

  if (/\b(machine learning|artificial intelligence|\bai\b|model training)\b/.test(query)) {
    title = "How machine learning works";
    labels = ["Collect example data", "Clean and prepare data", "Train a model", "Test its predictions", "Improve with feedback"];
  } else if (/\b(voice assistant|voice agent|speech|talking assistant|sir vibe)\b/.test(query)) {
    title = "How a voice assistant works";
    labels = ["You speak", "Speech recognition", "Language model", "Text-to-speech", "You hear the reply"];
  } else if (/\b(quadratic|algebra|equation|maths|mathematics)\b/.test(query)) {
    title = "A simple way to solve an equation";
    labels = ["Identify the equation", "Choose a method", "Work through each step", "Check the answer", "Practise a similar problem"];
  } else if (/\b(photosynthesis|plant|biology|life science)\b/.test(query)) {
    title = "How photosynthesis works";
    labels = ["Sunlight reaches the leaf", "Roots absorb water", "Leaves take in carbon dioxide", "Glucose is produced", "Oxygen is released"];
  } else if (/\b(project|plan|business|startup|roadmap)\b/.test(query)) {
    title = "A practical project roadmap";
    labels = ["Define the outcome", "Understand the people", "Plan the smallest version", "Build and test", "Learn and improve"];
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
  model: string,
  signal: AbortSignal,
  onEvent: (event: Record<string, any>) => void,
  workspaceContext: string
): Promise<void> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages: history, workspaceContext }),
    signal
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.error || "The assistant request failed.");
  }
  if (!response.body) throw new Error("Streaming is not supported by this browser.");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() || "";
    for (const chunk of chunks) {
      const line = chunk.split("\n").find((item) => item.startsWith("data:"));
      if (!line) continue;
      try {
        onEvent(JSON.parse(line.slice(5).trim()));
      } catch {
        // Ignore an incomplete event.
      }
    }
  }
}

function App() {
  const [workspace, setWorkspace] = useState<WorkspaceData>(loadWorkspace);
  const sessions = workspace.nodes;
  const activeId = workspace.activeNodeId;
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [selectedModel, setSelectedModel] = useState(readModelPreference);
  const [providerConfigured, setProviderConfigured] = useState(false);
  const [panel, setPanel] = useState<"assistant" | null>(null);
  const [draft, setDraft] = useState("");
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("voice");
  const [backgroundMode, setBackgroundMode] = useState<BackgroundMode>(readBackgroundPreference);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileTab, setProfileTab] = useState<"settings" | "nodes">("settings");
  const [activeTool, setActiveTool] = useState("selection");
  const [nodeCreateOpen, setNodeCreateOpen] = useState(false);
  const [connectingFromId, setConnectingFromId] = useState<string | null>(null);
  const [viewTransform, setViewTransform] = useState({ scrollX: 0, scrollY: 0, zoom: 1 });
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
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const cameraProviderRef = useRef<CameraPresenceProvider | null>(null);
  const apiRef = useRef<CanvasApi | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const voiceActiveRef = useRef(false);
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const persistTimer = useRef<number | null>(null);
  const lastSceneRef = useRef<any>(null);
  const lastCanvasChangeRef = useRef("");
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const workspaceMenuRef = useRef<HTMLDivElement | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const nodeCreateRef = useRef<HTMLDivElement | null>(null);
  const pendingToolRef = useRef<string | null>(null);
  const voiceControllerRef = useRef<VoiceInputController | null>(null);
  const ttsRef = useRef<KokoroSpeechProvider | null>(null);
  const playbackRef = useRef<AudioPlaybackController | null>(null);
  const voicePromptRef = useRef<(text: string) => void>(() => undefined);
  const activeSession = sessions.find((session) => session.id === activeId) || sessions[0];
  const setActiveId = useCallback((id: string) => setWorkspace((previous) => ({ ...previous, activeNodeId: id })), []);
  const updateSession = useCallback((id: string, updater: (session: any) => any) => {
    setWorkspace((previous) => {
      const current = previous.nodes.find((node) => node.id === id);
      if (!current) return previous;
      const updated = updater({ ...current, ...previous.board });
      return { ...previous, nodes: previous.nodes.map((node) => node.id === id ? {
        ...node, title: typeof updated.title === "string" ? updated.title : node.title,
        updatedAt: Number(updated.updatedAt) || Date.now(),
        messages: Array.isArray(updated.messages) ? updated.messages : node.messages,
        history: Array.isArray(updated.history) ? updated.history : node.history
      } : node) };
    });
  }, []);

  async function ensureTtsProvider(): Promise<KokoroSpeechProvider | null> {
    if (ttsRef.current) return ttsRef.current;
    const playback = playbackRef.current;
    if (!playback) return null;
    try {
      const { KokoroSpeechProvider: Provider } = await import("./tts/kokoro");
      const provider = new Provider(playback);
      ttsRef.current = provider;
      return provider;
    } catch {
      setVoiceStatus("Browser voice fallback available");
      return null;
    }
  }
  const workspaceContext = useMemo(() => {
    const nodes = [...workspace.nodes]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 48)
      .map((node) => ({
        id: node.id,
        title: node.title,
        kind: node.kind,
        hidden: node.hidden,
        groupId: node.groupId,
        connectedNodeIds: node.connections,
        recentContext: node.messages.slice(-2).map((message) => ({
          role: message.role,
          excerpt: message.content.slice(0, 180)
        }))
      }));
    return JSON.stringify({
      description: "One continuous workspace. Nodes are semantic threads within the same workspace, not separate workspaces.",
      activeNodeId: workspace.activeNodeId,
      totalNodeCount: workspace.nodes.length,
      includedRecentNodes: nodes.length,
      nodes
    });
  }, [workspace.activeNodeId, workspace.nodes]);

  useEffect(() => {
    if (sessions.length && (!activeId || !sessions.some((session) => session.id === activeId))) setActiveId(sessions[0].id);
  }, [activeId, sessions, setActiveId]);

  useEffect(() => {
    try {
      localStorage.setItem(WORKSPACE_KEY, JSON.stringify(workspace));
    } catch {
      setStatus("Storage full");
    }
  }, [workspace]);

  useEffect(() => {
    if (!activeSession) return;
    try {
      localStorage.setItem(MODEL_KEY, selectedModel);
    } catch {
      // Preferences are optional when storage is disabled.
    }
  }, [selectedModel, activeSession]);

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
    let lastMouthUpdate = 0;
    const playback = new AudioPlaybackController(
      (level) => {
        const now = performance.now();
        if (now - lastMouthUpdate >= 72 || level === 0) {
          lastMouthUpdate = now;
          setSirMouthLevel(level);
        }
      },
      () => {
        setSirMood("speaking");
        voiceControllerRef.current?.setPlaybackActive(true);
      },
      () => {
        setSirMouthLevel(0);
        setSirMood(voiceActiveRef.current ? "listening" : "idle");
        voiceControllerRef.current?.setPlaybackActive(false);
      }
    );
    const voice = new VoiceInputController({
      onTranscript: (text) => voicePromptRef.current(text),
      onInterim: setVoiceInterim,
      onActivity: (active) => {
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
    playbackRef.current = playback;
    voiceControllerRef.current = voice;
    return () => {
      void voice.stop();
      ttsRef.current?.cancel();
      void ttsRef.current?.unload();
      void playback.close();
      playbackRef.current = null;
      ttsRef.current = null;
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
      if (!nodeCreateRef.current?.contains(target)) setNodeCreateOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setWorkspaceMenuOpen(false);
        setProfileOpen(false);
        setNodeCreateOpen(false);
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
        const configured = Boolean(data.llmConfigured);
        setProviderConfigured(configured);
        if (configured) void refreshModels();
      })
      .catch(() => {
        if (!cancelled) setProviderConfigured(false);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!apiRef.current || !activeSession) return;
    apiRef.current.updateScene({
      elements: workspace.board.elements || [],
      appState: {
        ...(workspace.board.appState || {}),
        viewBackgroundColor: backgroundMode === "blank" ? "#ffffff" : "transparent"
      },
      files: workspace.board.files || {}
    });
    window.setTimeout(() => apiRef.current?.scrollToContent?.(workspace.board.elements || [], { fitToContent: true }), 80);
    lastSceneRef.current = activeSession.id;
  }, [activeId, backgroundMode]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [activeSession?.messages, panel]);

  // Sir Vibes follows the active semantic node, staying beside its card.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const placeBesideActiveNode = () => {
      const width = stage.clientWidth;
      const height = stage.clientHeight;
      const zoom = viewTransform.zoom || 1;
      if (!activeSession || activeSession.hidden) {
        setSirPosition({ x: 18, y: Math.max(18, height - 300) });
        return;
      }

      const nodeLeft = (activeSession.x + viewTransform.scrollX) * zoom;
      const nodeTop = (activeSession.y + viewTransform.scrollY) * zoom;
      const nodeWidth = 232 * zoom;
      const avatarWidth = 190;
      const avatarHeight = 300;
      const rightSpace = width - (nodeLeft + nodeWidth);
      const preferredX = rightSpace >= avatarWidth + 18
        ? nodeLeft + nodeWidth + 14
        : nodeLeft - avatarWidth - 14;
      const x = Math.max(8, Math.min(Math.max(8, width - avatarWidth - 8), preferredX));
      const y = Math.max(8, Math.min(Math.max(8, height - avatarHeight - 8), nodeTop - 45));
      setSirPosition((current) =>
        current && Math.abs(current.x - x) < 2 && Math.abs(current.y - y) < 2
          ? current
          : { x, y }
      );

      const targetX = (activeSession.x + viewTransform.scrollX + 116) * zoom;
      const targetY = (activeSession.y + viewTransform.scrollY + 70) * zoom;
      setSirGaze({
        x: Math.max(-1, Math.min(1, (targetX - (x + 95)) / 160)),
        y: Math.max(-1, Math.min(1, (targetY - (y + 155)) / 150))
      });
    };

    placeBesideActiveNode();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(placeBesideActiveNode) : null;
    observer?.observe(stage);
    window.addEventListener("resize", placeBesideActiveNode);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", placeBesideActiveNode);
    };
  }, [
    activeId,
    activeSession?.x,
    activeSession?.y,
    activeSession?.hidden,
    viewTransform.scrollX,
    viewTransform.scrollY,
    viewTransform.zoom
  ]);

  async function refreshModels() {
    setLoadingModels(true);
    try {
      const response = await fetch("/api/models");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not fetch models.");
      const list = (data.models || []) as OpenRouterModel[];
      setModels(list);
      setSelectedModel((current) => current || list[0]?.id || "openai/gpt-4o-mini");
    } catch {
      // Model discovery is optional. Local demo mode remains available offline.
      setModels([]);
    } finally {
      setLoadingModels(false);
    }
  }

  const onCanvasReady = useCallback((api: CanvasApi | null) => {
    apiRef.current = api;
    if (api && activeSession) {
      api.updateScene({ elements: workspace.board.elements || [],
        appState: { ...(workspace.board.appState || {}), viewBackgroundColor: backgroundMode === "blank" ? "#ffffff" : "transparent" },
        files: workspace.board.files || {} });
      if (pendingToolRef.current && api.setActiveTool) {
        const type = pendingToolRef.current;
        api.setActiveTool({ type, locked: !["selection", "hand", "eraser"].includes(type) });
        pendingToolRef.current = null;
      }
    }
  }, [activeId, backgroundMode]);

  const onCanvasChange = useCallback((elements: any[], appState: any, files: Record<string, any>) => {
    if (!activeSession) return;

    const nextTool = String(appState.activeTool?.type || "selection");
    setActiveTool((current) => current === nextTool ? current : nextTool);

    const zoom = typeof appState.zoom === "number" ? appState.zoom : Number(appState.zoom?.value) || 1;
    const nextViewport = {
      scrollX: Number(appState.scrollX) || 0,
      scrollY: Number(appState.scrollY) || 0,
      zoom
    };
    setViewTransform((current) =>
      current.scrollX === nextViewport.scrollX &&
      current.scrollY === nextViewport.scrollY &&
      current.zoom === nextViewport.zoom
        ? current
        : nextViewport
    );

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

    if (persistTimer.current) window.clearTimeout(persistTimer.current);
    setStatus("Saving…");
    persistTimer.current = window.setTimeout(() => setWorkspace((previous) => {
      if (JSON.stringify(previous.board) === signature) return previous;
      return {
        ...previous,
        board: nextBoard,
        nodes: previous.nodes.map((node) => node.id === activeSession.id
          ? { ...node, updatedAt: Date.now() }
          : node)
      };
    }), 450);
  }, [activeSession?.id, backgroundMode]);

  const addActivityMessage = (text: string) => {
    if (!activeSession) return;
    updateSession(activeSession.id, (session) => ({
      ...session,
      messages: [...session.messages, { role: "assistant", content: text }]
    }));
  };

  async function processPrompt(rawPrompt: string, fromVoice = false): Promise<void> {
    const prompt = rawPrompt.trim();
    if (!prompt || busy || !activeSession) return;
    const api = apiRef.current;
    if (!api) {
      setNotice("The whiteboard is still loading. Try again in a moment.");
      return;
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
    const currentId = activeSession.id;
    const history: LlmMessage[] = [
      ...activeSession.history,
      { role: "user", content: prompt }
    ];
    updateSession(currentId, (session) => ({
      ...session,
      title: ["New chat", "New project", "New learning", "Start here"].includes(session.title) ? prompt.replace(/\\s+/g, " ").slice(0, 42) : session.title,
      updatedAt: Date.now(),
      messages: [...session.messages, { role: "user", content: prompt }, { role: "assistant", content: "…" }],
      history
    }));

    let completed = false;
    let spokenReply = "";
    try {
      if (!providerConfigured) {
        spokenReply = runLocalDemoAgent(prompt, api);
        history.push({ role: "assistant", content: spokenReply });
        updateSession(currentId, (session) => ({
          ...session,
          messages: [
            ...session.messages.slice(0, -1),
            { role: "assistant", content: spokenReply }
          ],
          history,
          updatedAt: Date.now()
        }));
        setNotice("Local demo mode · no API keys required");
        completed = true;

        if (fromVoice && voiceActiveRef.current && spokenReply.trim()) {
          try {
            const tts = await ensureTtsProvider();
            const playback = playbackRef.current;
            if (tts && playback) {
              setSirMood("speaking");
              const turn = await tts.openTurn();
              turn.pushText(spokenReply);
              await turn.finish();
              await playback.waitForIdle();
            }
          } catch {
            setVoiceStatus("Browser voice fallback available");
          }
        } else {
          setSirMood("happy");
        }
        return;
      }

      for (let round = 0; round < 5; round += 1) {
        let responseText = "";
        let calls: ToolCall[] = [];
        await streamCompletion(history, selectedModel || "openai/gpt-4o-mini", controller.signal, (message) => {
          if (message.type === "delta" && typeof message.text === "string") {
            const previousText = responseText;
            responseText += message.text;
            updateSession(currentId, (session) => {
              const next = [...session.messages];
              const last = next[next.length - 1];
              if (last?.role === "assistant" && (last.content === "…" || last.content === previousText)) {
                next[next.length - 1] = { role: "assistant", content: responseText };
              } else {
                next.push({ role: "assistant", content: responseText });
              }
              return { ...session, messages: next };
            });
          }
          if (message.type === "tool_calls" && Array.isArray(message.calls)) {
            calls = message.calls as ToolCall[];
          }
          if (message.type === "error") throw new Error(message.message || "The model request failed.");
        }, workspaceContext);

        if (controller.signal.aborted) return;
        if (!calls.length) {
          if (responseText) {
            history.push({ role: "assistant", content: responseText });
            spokenReply = responseText;
          } else {
            updateSession(currentId, (session) => ({
              ...session,
              messages: session.messages.filter((message: DisplayMessage, index: number) =>
                !(index === session.messages.length - 1 && message.role === "assistant" && message.content === "…")
              )
            }));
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
          setNotice("Working on the whiteboard: " + call.name.replaceAll("_", " ") + "…");
          let result: unknown;
          try {
            result = executeCanvasTool(api, call);
          } catch (error) {
            result = { error: error instanceof Error ? error.message : "Canvas operation failed." };
          }
          history.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify(result)
          });
        }

        updateSession(currentId, (session) => ({
          ...session,
          history,
          updatedAt: Date.now()
        }));
      }

      if (!completed && !controller.signal.aborted) {
        history.push({ role: "user", content: "Continue from the tool results and briefly report what changed." });
        let responseText = "";
        await streamCompletion(history, selectedModel, controller.signal, (message) => {
          if (message.type === "delta" && typeof message.text === "string") responseText += message.text;
          if (message.type === "error") throw new Error(message.message || "The model request failed.");
        }, workspaceContext);
        if (responseText) {
          history.push({ role: "assistant", content: responseText });
          spokenReply = responseText;
          addActivityMessage(responseText);
        }
      }
      updateSession(currentId, (session) => ({ ...session, history, updatedAt: Date.now() }));
      setNotice("");

      if (fromVoice && voiceActiveRef.current && spokenReply.trim()) {
        try {
          const tts = await ensureTtsProvider();
          const playback = playbackRef.current;
          if (tts && playback) {
            setSirMood("speaking");
            const turn = await tts.openTurn();
            turn.pushText(spokenReply);
            await turn.finish();
            await playback.waitForIdle();
          }
        } catch (error) {
          setVoiceStatus("Voice reply unavailable");
          setNotice(error instanceof Error ? error.message : "Speech output failed.");
          setSirMood("confused");
        }
      } else if (spokenReply.trim()) {
        setSirMood("happy");
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setNotice(error instanceof Error ? error.message : "Something went wrong.");
        setSirMood("confused");
      }
    } finally {
      setBusy(false);
      busyRef.current = false;
      abortRef.current = null;
      setSirMood((current) =>
        current === "thinking" || current === "speaking"
          ? (voiceActiveRef.current ? "listening" : "idle")
          : current
      );
    }
  }

  async function submitPrompt(event?: React.FormEvent) {
    event?.preventDefault();
    if (workspaceMode !== "chat") return;
    await processPrompt(draft, false);
  }

  async function startVoice() {
    if (voiceActiveRef.current) return;
    const voice = voiceControllerRef.current;
    const playback = playbackRef.current;
    if (!voice || !playback) {
      setNotice("Voice services are still starting. Try again.");
      return;
    }
    try {
      await playback.unlock();
      setVoiceStatus("Requesting microphone permission…");
      setVoiceInterim("");
      voiceActiveRef.current = true;
      setVoiceActive(true);
      setSirMood("listening");
      // Load Kokoro only when an actual reply needs speech output.
      await voice.start("browser", false);
      setVoiceStatus("Listening · speak naturally");
    } catch (error) {
      voiceActiveRef.current = false;
      setVoiceActive(false);
      setSirMood("confused");
      setVoiceStatus("Microphone unavailable");
      setNotice(error instanceof Error ? error.message : "Could not start the microphone.");
    }
  }

  async function stopVoice() {
    voiceActiveRef.current = false;
    setVoiceActive(false);
    setVoiceInterim("");
    await voiceControllerRef.current?.stop();
    ttsRef.current?.cancel();
    playbackRef.current?.stop();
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
    if (voiceActiveRef.current) void processPrompt(text, true);
  };

  function stopGeneration() {
    abortRef.current?.abort();
    ttsRef.current?.cancel();
    setBusy(false);
    setNotice("Stopped.");
  }

  function createNode(kind: NodeKind = "chat") {
    const index = sessions.length;
    const title = kind === "project" ? "New project" : kind === "learning" ? "New learning" : "New chat";
    const node = makeSession(title, kind, 180 + (index % 3) * 350, 150 + Math.floor(index / 3) * 245);
    setWorkspace((previous) => ({ ...previous, nodes: [...previous.nodes, node], activeNodeId: node.id }));
    setNodeCreateOpen(false); setPanel(workspaceMode === "chat" ? "assistant" : null);
    setNotice(`${kind === "learning" ? "Learning" : kind === "project" ? "Project" : "Chat"} node created.`);
  }
  function selectNode(id: string) {
    if (connectingFromId) { if (connectingFromId !== id) connectNodes(connectingFromId, id); else setConnectingFromId(null); return; }
    setActiveId(id); setPanel(workspaceMode === "chat" ? "assistant" : null);
  }
  function connectNodes(fromId: string, toId: string) {
    if (fromId === toId) return;
    setWorkspace((previous) => {
      const from = previous.nodes.find((node) => node.id === fromId), to = previous.nodes.find((node) => node.id === toId);
      if (!from || !to) return previous;
      const groupId = from.groupId || to.groupId || crypto.randomUUID(), mergeGroups = new Set([from.groupId, to.groupId].filter(Boolean));
      return { ...previous, nodes: previous.nodes.map((node) => {
        const inGroup = node.id === fromId || node.id === toId || Boolean(node.groupId && mergeGroups.has(node.groupId));
        if (!inGroup) return node;
        return { ...node, groupId, connections: node.id === fromId ? Array.from(new Set([...node.connections, toId]))
          : node.id === toId ? Array.from(new Set([...node.connections, fromId])) : node.connections };
      }) };
    });
    setConnectingFromId(null); setActiveId(toId); setNotice("Nodes connected and grouped.");
  }
  function toggleNodeHidden(id: string) {
    setWorkspace((previous) => {
      const node = previous.nodes.find((item) => item.id === id);
      const nextActive = node && !node.hidden && previous.activeNodeId === id
        ? (previous.nodes.find((item) => item.id !== id && !item.hidden)?.id || id) : previous.activeNodeId;
      return { ...previous, activeNodeId: nextActive, nodes: previous.nodes.map((item) => item.id === id ? { ...item, hidden: !item.hidden } : item) };
    });
  }
  function deleteNode(id: string) {
    setWorkspace((previous) => {
      const remaining = previous.nodes.filter((node) => node.id !== id), nodes = remaining.length ? remaining : [makeSession("Start here", "chat", 180, 160)];
      const ids = new Set(nodes.map((node) => node.id));
      return { ...previous, nodes: nodes.map((node) => ({ ...node, connections: node.connections.filter((connected) => ids.has(connected)) })),
        activeNodeId: previous.activeNodeId === id ? nodes[0].id : previous.activeNodeId };
    });
    if (connectingFromId === id) setConnectingFromId(null);
    setNotice("Node deleted. Existing board content remains on the shared canvas.");
  }
  const activateCanvasTool = useCallback((type: string) => {
    const api = apiRef.current;
    if (!api?.setActiveTool) { pendingToolRef.current = type; setNotice("Connecting to the canvas tools…"); return; }
    try {
      api.setActiveTool({ type, locked: !["selection", "hand", "eraser"].includes(type) });
      setActiveTool(String(api.getAppState()?.activeTool?.type || type)); setNotice("");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not activate that canvas tool."); }
  }, []);

  const filteredModels = useMemo(() => {
    const query = modelSearch.trim().toLowerCase();
    if (!query) return models;
    return models.filter((model) => (model.name + " " + model.id).toLowerCase().includes(query));
  }, [models, modelSearch]);

  const toolItems = [
    { type: "selection", label: "Select", icon: "cursor" },
    { type: "rectangle", label: "Rectangle", icon: "square" },
    { type: "diamond", label: "Diamond", icon: "diamond" },
    { type: "ellipse", label: "Ellipse", icon: "circle" },
    { type: "arrow", label: "Arrow", icon: "arrow" },
    { type: "line", label: "Line", icon: "line" },
    { type: "freedraw", label: "Draw", icon: "pen" },
    { type: "text", label: "Text", icon: "text" },
    { type: "eraser", label: "Eraser", icon: "eraser" },
    { type: "hand", label: "Pan", icon: "hand" }
  ];
  const zoom = viewTransform.zoom || 1;
  const visibleNodes = sessions.filter((node) => !node.hidden);
  const nodeScreenPoint = (node: Session) => ({ x: (node.x + viewTransform.scrollX + 116) * zoom, y: (node.y + viewTransform.scrollY + 70) * zoom });
  const latestAssistantText = [...(activeSession?.messages || [])]
    .reverse()
    .find((message) => message.role === "assistant" && message.content !== "…" && message.content.trim())?.content || "";
  const sirLine = voiceInterim || (
    busy
      ? "Give me a moment. I'm working on it."
      : latestAssistantText
        ? latestAssistantText.slice(0, 112)
        : voiceActive
          ? voiceStatus
          : "Tap Talk and tell me what you want to create."
  );

  function moveSirVibes(next: { x: number; y: number }) {
    const stage = stageRef.current;
    if (!stage) return;
    setSirPosition({
      x: Math.max(8, Math.min(Math.max(8, stage.clientWidth - 190), next.x)),
      y: Math.max(8, Math.min(Math.max(8, stage.clientHeight - 300), next.y))
    });
  }

  function handleStagePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!sirPosition) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const pointerX = event.clientX - bounds.left;
    const pointerY = event.clientY - bounds.top;
    const nextX = Math.max(-1, Math.min(1, (pointerX - (sirPosition.x + 95)) / 150));
    const nextY = Math.max(-1, Math.min(1, (pointerY - (sirPosition.y + 155)) / 145));
    setSirGaze((current) =>
      Math.abs(current.x - nextX) < .035 && Math.abs(current.y - nextY) < .035
        ? current
        : { x: nextX, y: nextY }
    );
  }

  function handleStagePointerLeave() {
    if (!activeSession || !sirPosition) return;
    const target = nodeScreenPoint(activeSession);
    setSirGaze({
      x: Math.max(-1, Math.min(1, (target.x - (sirPosition.x + 95)) / 160)),
      y: Math.max(-1, Math.min(1, (target.y - (sirPosition.y + 155)) / 150))
    });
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

        <div className="header-toolbar" role="toolbar" aria-label="Whiteboard tools">
          <div className="tool-group">{toolItems.slice(0, 4).map((tool) => <button key={tool.type} type="button" className={activeTool === tool.type ? "canvas-tool active" : "canvas-tool"} title={tool.label} aria-label={tool.label} aria-pressed={activeTool === tool.type} onClick={() => activateCanvasTool(tool.type)}><Icon name={tool.icon}/></button>)}</div>
          <span className="toolbar-divider"/>
          <div className="tool-group">{toolItems.slice(4, 8).map((tool) => <button key={tool.type} type="button" className={activeTool === tool.type ? "canvas-tool active" : "canvas-tool"} title={tool.label} aria-label={tool.label} aria-pressed={activeTool === tool.type} onClick={() => activateCanvasTool(tool.type)}><Icon name={tool.icon}/></button>)}</div>
          <span className="toolbar-divider"/>
          <div className="tool-group">{toolItems.slice(8).map((tool) => <button key={tool.type} type="button" className={activeTool === tool.type ? "canvas-tool active" : "canvas-tool"} title={tool.label} aria-label={tool.label} aria-pressed={activeTool === tool.type} onClick={() => activateCanvasTool(tool.type)}><Icon name={tool.icon}/></button>)}</div>
        </div>

        <div className="header-controls">
          <div className="node-create-wrap" ref={nodeCreateRef}>
            <button className="new-node-trigger" type="button" onClick={() => { setNodeCreateOpen((open) => !open); setWorkspaceMenuOpen(false); setProfileOpen(false); }} aria-expanded={nodeCreateOpen}><Icon name="plus"/><span>New node</span><Icon name="chevron"/></button>
            {nodeCreateOpen && <div className="node-create-menu" role="menu">
              <div className="popover-kicker">CREATE A NODE</div>
              <button role="menuitem" onClick={() => createNode("chat")}><Icon name="message"/><span><strong>Chat</strong><small>A conversation with its own context</small></span></button>
              <button role="menuitem" onClick={() => createNode("project")}><Icon name="board"/><span><strong>Project</strong><small>Work, plan and build something</small></span></button>
              <button role="menuitem" onClick={() => createNode("learning")}><Icon name="spark"/><span><strong>Learning</strong><small>Explore a topic and build knowledge</small></span></button>
            </div>}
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
                <div className="profile-tabs" role="tablist">
                  <button className={profileTab === "settings" ? "profile-tab active" : "profile-tab"} onClick={() => setProfileTab("settings")}>Settings</button>
                  <button className={profileTab === "nodes" ? "profile-tab active" : "profile-tab"} onClick={() => setProfileTab("nodes")}>Nodes</button>
                </div>

                {profileTab === "settings" ? (
                  <div className="settings-content profile-settings">
                    <div className="settings-card">
                      <div className="settings-card-title">
                        <span className="provider-mark">O</span>
                        <div><strong>OpenRouter</strong><small>Language model provider</small></div>
                        <span className={providerConfigured ? "connection-state online" : "connection-state"}>{providerConfigured ? "Connected" : "Local demo"}</span>
                      </div>
                      {!providerConfigured && (
                        <div className="configuration-warning">
                          Local demo is active. The whiteboard, Sir Vibe and built-in diagram agent work now without credentials. Add an OpenRouter key later for full AI conversations and model selection.
                        </div>
                      )}
                      <label className="setting-label" htmlFor="model-search">Find a model</label>
                      <input id="model-search" className="model-search" value={modelSearch} onChange={(event) => setModelSearch(event.target.value)} placeholder="Search model name or provider…"/>
                      <label className="setting-label" htmlFor="model-select">Active language model</label>
                      <select id="model-select" className="model-select" value={selectedModel} onChange={(event) => setSelectedModel(event.target.value)}>
                        {selectedModel && !models.some((model) => model.id === selectedModel) && <option value={selectedModel}>{selectedModel}</option>}
                        {filteredModels.map((model) => <option key={model.id} value={model.id}>{model.name} · {model.id}</option>)}
                      </select>
                      <div className="model-footnote">{models.length} models with tool-calling support in the catalogue.</div>
                      <button className="refresh-models" onClick={() => void refreshModels()} disabled={loadingModels}>
                        {loadingModels ? "Refreshing catalogue…" : "Refresh model catalogue"}
                      </button>
                    </div>
                    <div className="settings-card">
                      <div className="setting-section-title">WORKSPACE</div>
                      <div className="setting-row"><span>Default interaction</span><strong>Voice</strong></div>
                      <div className="setting-row"><span>Background</span><strong>{backgroundMode[0].toUpperCase() + backgroundMode.slice(1)}</strong></div>
                      <div className="setting-row"><span>Autosave</span><strong>On · this browser</strong></div>
                    </div>
                    <div className="settings-card">
                      <div className="setting-section-title">PRIVACY</div>
                      <p className="privacy-description">Your OpenRouter key stays on the server. Board content and messages are sent to the selected model when you use AI. Sessions stay in this browser.</p>
                    </div>
                  </div>
                ) : (
                  <div className="sessions-content profile-sessions">
                    <div className="node-manager-intro">Every chat, project and learning thread lives as a node on this one canvas.</div>
                    <div className="node-manager-actions">
                      <button className="new-session-button" onClick={() => createNode("chat")}><Icon name="plus"/> Chat</button>
                      <button className="new-session-button" onClick={() => createNode("project")}><Icon name="plus"/> Project</button>
                      <button className="new-session-button" onClick={() => createNode("learning")}><Icon name="plus"/> Learning</button>
                    </div>
                    <div className="section-caption">ALL NODES · {sessions.length}</div>
                    <div className="session-list">
                      {sessions.slice().sort((x, y) => y.updatedAt - x.updatedAt).map((node) => (
                        <div key={node.id} className={(node.id === activeId ? "session-card selected" : "session-card") + (node.hidden ? " node-hidden" : "")}>
                          <button className="session-select" onClick={() => { if (node.hidden) toggleNodeHidden(node.id); selectNode(node.id); setProfileOpen(false); }}>
                            <span className="session-icon"><Icon name={node.kind === "learning" ? "spark" : node.kind === "project" ? "board" : "message"}/></span>
                            <span className="session-meta"><strong>{node.title}</strong><small>{node.kind.toUpperCase()} · {node.messages.length} messages · {node.hidden ? "Hidden" : "Visible"}{node.groupId ? " · Grouped" : ""}</small></span>
                          </button>
                          <button className="session-delete" title={node.hidden ? "Show node" : "Hide node"} onClick={() => toggleNodeHidden(node.id)}><Icon name={node.hidden ? "eye" : "eyeOff"}/></button>
                          <button className="session-delete" title="Delete node" onClick={() => deleteNode(node.id)}><Icon name="trash"/></button>
                        </div>
                      ))}
                    </div>
                    <p className="storage-note">Nodes and their conversations are saved locally. The whiteboard itself is shared by every node.</p>
                  </div>                )}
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
                tools: { image: false }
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

          <div className="semantic-node-overlay" aria-label="Semantic workspace nodes">
            <svg className="semantic-node-edges" aria-hidden="true">
              {visibleNodes.flatMap((node) => node.connections.filter((id) => node.id.localeCompare(id) < 0).map((id) => {
                const target = visibleNodes.find((item) => item.id === id);
                if (!target) return null;
                const p1 = nodeScreenPoint(node), p2 = nodeScreenPoint(target);
                return <line key={node.id + ":" + id} x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y}/>;
              }))}
            </svg>
            {visibleNodes.map((node) => <article key={node.id}
              className={"semantic-node" + (node.id === activeId ? " selected" : "") + (connectingFromId === node.id ? " connecting" : "")}
              style={{ left: (node.x + viewTransform.scrollX) * zoom, top: (node.y + viewTransform.scrollY) * zoom, transform: `scale(${zoom})` }}
              onClick={() => selectNode(node.id)} role="button" tabIndex={0}
              aria-label={`Open ${node.kind} node ${node.title}`}
              onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectNode(node.id); } }}>
              <div className="semantic-node-head">
                <span className={"semantic-node-kind kind-" + node.kind}>{node.kind === "project" ? "PROJECT" : node.kind === "learning" ? "LEARNING" : "CHAT"}</span>
                {node.groupId && <span className="semantic-node-group">GROUP</span>}
                <span className="semantic-node-spacer"/>
                <button title="Hide node" aria-label="Hide node" onClick={(event) => { event.stopPropagation(); toggleNodeHidden(node.id); }}><Icon name="eyeOff"/></button>
                <button title="Delete node" aria-label="Delete node" onClick={(event) => { event.stopPropagation(); deleteNode(node.id); }}><Icon name="trash"/></button>
              </div>
              <strong className="semantic-node-title">{node.title}</strong>
              <span className="semantic-node-meta">{node.messages.length} messages · updated {new Date(node.updatedAt).toLocaleDateString()}</span>
              <div className="semantic-node-foot"><span>{node.id === activeId ? "ACTIVE" : "OPEN NODE"}</span>
                <button onClick={(event) => { event.stopPropagation(); if (connectingFromId === node.id) setConnectingFromId(null); else { setConnectingFromId(node.id); setNotice("Choose another node to connect and group it."); } }}>{connectingFromId === node.id ? "Cancel" : "Connect"}</button>
              </div>
            </article>)}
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
            line={sirLine}
            voiceActive={voiceActive}
            voiceLevel={sirMouthLevel}
            gaze={sirGaze}
            position={sirPosition || { x: 20, y: 180 }}
            onMove={moveSirVibes}
            onTalkToggle={toggleSirVoice}
          />

          <div className="board-context">
            <span className="context-dot"/>
            <span>ONE CONTINUOUS WORKSPACE</span>
            <span className="context-divider">/</span>
            <span>{sessions.length} nodes · {workspace.board.elements.length} objects · {status}</span>
          </div>

          {workspaceMode === "chat" && (
            <form className="quick-prompt" onSubmit={submitPrompt}>
              <div className="prompt-mark"><Icon name="spark"/></div>
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Ask AI to explain, draw, organise or brainstorm…"
                aria-label="Ask the AI assistant"
                disabled={busy}
              />
              {busy ? (
                <button type="button" className="prompt-stop" onClick={stopGeneration}>Stop</button>
              ) : (
                <button type="submit" className="prompt-send" disabled={!draft.trim()} aria-label="Send to assistant"><Icon name="send"/></button>
              )}
            </form>
          )}

          {workspaceMode === "voice" && (
            <div className="voice-dock">
              <button className={voiceActive ? "voice-action active" : "voice-action"} onClick={() => voiceActive ? void stopVoice() : void startVoice()} aria-label={voiceActive ? "Stop voice mode" : "Start voice mode"}>
                {voiceActive ? <Icon name="stop"/> : <Icon name="mic"/>}
              </button>
              <span className="voice-dock-copy">
                <strong>{voiceActive ? voiceStatus : "Voice mode"}</strong>
                <small>{voiceInterim || (voiceActive ? "Speak naturally · interrupt whenever" : "Tap the microphone to start talking")}</small>
              </span>
              {busy && <button type="button" className="voice-stop" onClick={stopGeneration}>Stop response</button>}
            </div>
          )}

          {notice && <div className="toast-notice" role="status">{notice}</div>}
        </div>

        {panel === "assistant" && workspaceMode === "chat" && (
          <aside className="side-panel">
            <div className="side-panel-header">
              <div>
                <div className="panel-kicker">YOUR CONVERSATION</div>
                <h2>Chat</h2>
              </div>
              <button className="close-panel" onClick={() => setPanel(null)} aria-label="Close chat panel"><Icon name="close"/></button>
            </div>
            <div className="chat-feed">
              {(activeSession?.messages || []).length === 0 && (
                <div className="empty-chat">
                  <span className="empty-icon"><Icon name="board"/></span>
                  <strong>Think out loud.</strong>
                  <p>I can map ideas, create flowcharts, explain concepts and organise your thinking visually.</p>
                  <div className="suggestion-list">
                    <button onClick={() => setDraft("Draw a simple flowchart showing how an AI voice assistant works.")}>Draw an AI voice assistant flowchart <Icon name="arrow"/></button>
                    <button onClick={() => setDraft("Teach me the basics of machine learning using a visual diagram.")}>Teach me with a diagram <Icon name="arrow"/></button>
                    <button onClick={() => setDraft("Help me organise my next project into clear steps.")}>Plan a project <Icon name="arrow"/></button>
                  </div>
                </div>
              )}
              {(activeSession?.messages || []).map((message: DisplayMessage, index: number) => (
                <div className={"chat-message " + (message.role === "user" ? "from-user" : "from-assistant")} key={index}>
                  <div className="message-role">{message.role === "user" ? "YOU" : "eSirVibe"}</div>
                  <div className="message-text">{message.content}</div>
                </div>
              ))}
              {busy && <div className="thinking-indicator"><span/><span/><span/> Working on it</div>}
              <div ref={messagesEndRef}/>
            </div>
          </aside>
        )}
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
