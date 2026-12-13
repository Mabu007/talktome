import * as React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Excalidraw, convertToExcalidrawElements } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import "./workspace.css";
import { AudioPlaybackController } from "./audio-playback";
import { KokoroSpeechProvider } from "./tts/kokoro";
import { VoiceInputController } from "./voice-input";
import { SirVibes, type SirVibesMood } from "./sir-vibes";
import {
  createExecutionRecord, makeExecutionLog,
  type ExecutionRecord, type ExecutionState, type NodeKind, type WorkspaceEdge, type EdgeType
} from "./nodes/types";
import { addDirectedEdge, dependenciesForNode, hasDependencyPath, migrateLegacyEdges, removeNodeEdges, removeDirectedEdge, topologicalNodeIds } from "./nodes/graph";
import { NodeRuntimeClient, readExecutionToken, writeExecutionToken } from "./nodes/runtime-client";
import { ExecutionNodeInspector } from "./nodes/inspector";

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
type Session = {
  id: string; title: string; kind: NodeKind; createdAt: number; updatedAt: number;
  x: number; y: number; width: number; height: number;
  hidden: boolean; groupId: string | null; connections: string[];
  messages: DisplayMessage[]; history: LlmMessage[];
  execution: ExecutionRecord;
};
type WorkspaceData = {
  id: string; activeNodeId: string; nodes: Session[]; edges: WorkspaceEdge[];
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

function isNodeKind(value: unknown): value is NodeKind {
  return ["chat", "project", "learning", "terminal", "browser", "app"].includes(String(value));
}
function makeSession(title = "New chat", kind: NodeKind = "chat", x = 160, y = 160): Session {
  const now = Date.now();
  return {
    id: crypto.randomUUID(), title, kind, createdAt: now, updatedAt: now,
    x, y, width: kind === "terminal" || kind === "browser" ? 270 : 232, height: 150,
    hidden: false, groupId: null, connections: [], messages: [], history: [],
    execution: createExecutionRecord(kind)
  };
}
function loadWorkspace(): WorkspaceData {
  try {
    const saved = JSON.parse(localStorage.getItem(WORKSPACE_KEY) || "null");
    if (saved && Array.isArray(saved.nodes) && saved.board) {
      const nodes: Session[] = saved.nodes.map((item: Partial<Session>, index: number) => {
        const kind: NodeKind = isNodeKind(item.kind) ? item.kind : "chat";
        const base = makeSession(item.title || `Node ${index + 1}`, kind);
        return {
          ...base, ...item, kind,
          createdAt: Number(item.createdAt) || Number(item.updatedAt) || base.createdAt,
          width: Number(item.width) || base.width, height: Number(item.height) || base.height,
          x: Number.isFinite(item.x) ? Number(item.x) : 160 + (index % 3) * 340,
          y: Number.isFinite(item.y) ? Number(item.y) : 150 + Math.floor(index / 3) * 230,
          hidden: Boolean(item.hidden), groupId: typeof item.groupId === "string" ? item.groupId : null,
          connections: Array.isArray(item.connections) ? item.connections : [],
          messages: Array.isArray(item.messages) ? item.messages : [],
          history: Array.isArray(item.history) ? item.history : [],
          execution: item.execution && typeof item.execution === "object" ? item.execution : createExecutionRecord(kind)
        } as Session;
      });
      const first = nodes[0] || makeSession("Start here");
      return {
        id: saved.id || crypto.randomUUID(),
        activeNodeId: nodes.some((node) => node.id === saved.activeNodeId) ? saved.activeNodeId : first.id,
        nodes: nodes.length ? nodes : [first],
        edges: Array.isArray(saved.edges) ? saved.edges : migrateLegacyEdges(nodes),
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
      return { id: crypto.randomUUID(), activeNodeId: nodes[0].id, nodes, edges: [], board: { elements, appState: legacy[0]?.appState || {}, files } };
    }
  } catch { /* recover with an empty workspace */ }
  const node = makeSession("Start here", "chat", 180, 160);
  return { id: crypto.randomUUID(), activeNodeId: node.id, nodes: [node], edges: [], board: { elements: [], appState: {}, files: {} } };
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
    user: <><circle cx="12" cy="8" r="3.5"/><path d="M5 21a7 7 0 0 1 14 0"/></>,
    palette: <><path d="M12 3a9 9 0 1 0 0 18h1.3a2 2 0 0 0 1.2-3.6 1.5 1.5 0 0 1 .9-2.7H17a4 4 0 0 0 4-4c0-4.3-4-7.7-9-7.7Z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7.5" r="1"/><circle cx="15" cy="8" r="1"/></>,
    grid: <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
    dots: <><circle cx="5" cy="5" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="19" cy="5" r="1"/><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="19" r="1"/><circle cx="12" cy="19" r="1"/><circle cx="19" cy="19" r="1"/></>,
    blank: <><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 7h10v10H7z"/></>,
    stop: <rect x="6" y="6" width="12" height="12" rx="2"/>,
    terminal: <><path d="m4 6 6 5-6 5"/><path d="M12 16h8"/><rect x="2.5" y="3" width="19" height="18" rx="2"/></>,
    globe: <><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/></>,
    app: <><rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><rect x="13" y="13" width="8" height="8" rx="1.5"/></>,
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
    const latest = api.getSceneElements();
    const next = [...latest, ...created];
    api.updateScene({ elements: next, captureUpdate: "IMMEDIATELY" } as any);
    if (created.length) api.scrollToContent?.(next, { fitToContent: true, animate: true });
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
      const latest = api.getSceneElements();
      api.updateScene({
        elements: latest.map((element) => selectedIds.has(element.id)
          ? { ...element, ...changes, x: element.x + deltaX, y: element.y + deltaY, version: (element.version || 0) + 1, versionNonce: Math.floor(Math.random() * 0x7fffffff), updated: Date.now() }
          : element),
        captureUpdate: "IMMEDIATELY"
      } as any);
      return { updated: selectedIds.size, changes };
    }
    case "board_delete_selected": {
      const selected = api.getAppState()?.selectedElementIds || {};
      const selectedIds = new Set(Object.keys(selected).filter((id) => selected[id]));
      if (!selectedIds.size) return { deleted: 0, message: "Nothing is selected." };
      const latest = api.getSceneElements();
      const now = Date.now();
      api.updateScene({
        elements: latest.map((element) => selectedIds.has(element.id)
          ? { ...element, isDeleted: true, version: (element.version || 0) + 1, versionNonce: Math.floor(Math.random() * 0x7fffffff), updated: now }
          : element),
        captureUpdate: "IMMEDIATELY"
      } as any);
      return { deleted: selectedIds.size };
    }
    case "board_clear":
      api.updateScene({ elements: [], appState: { selectedElementIds: {} }, captureUpdate: "IMMEDIATELY" } as any);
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
  const [inspectorNodeId, setInspectorNodeId] = useState<string | null>(null);
  const [executionToken, setExecutionToken] = useState(readExecutionToken);
  const [executionTokenInput, setExecutionTokenInput] = useState(readExecutionToken);
  const [executionCapabilities, setExecutionCapabilities] = useState<Record<string, any> | null>(null);
  const [executionBusyNodeId, setExecutionBusyNodeId] = useState<string | null>(null);
  const dragNodeRef = useRef<{ id: string; pointerId: number; startX: number; startY: number; nodeX: number; nodeY: number } | null>(null);
  const runtimeClientRef = useRef(new NodeRuntimeClient());
  const workspaceRef = useRef(workspace);
  const [viewTransform, setViewTransform] = useState({ scrollX: 0, scrollY: 0, zoom: 1 });
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState("Microphone off");
  const [voiceInterim, setVoiceInterim] = useState("");
  const [sirMood, setSirMood] = useState<SirVibesMood>("idle");
  const [sirMouthLevel, setSirMouthLevel] = useState(0);
  const [sirPosition, setSirPosition] = useState<{ x: number; y: number } | null>(null);
  const [sirGaze, setSirGaze] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("Saved locally");
  const [notice, setNotice] = useState("");
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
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
  const inspectorNode = sessions.find((session) => session.id === inspectorNodeId) || null;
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
        execution: node.execution ? {
          status: node.execution.status,
          provider: node.execution.provider,
          taskId: node.execution.taskId,
          output: typeof node.execution.outputData === "string" ? node.execution.outputData.slice(0, 400) : node.execution.outputData == null ? null : JSON.stringify(node.execution.outputData).slice(0, 400),
          error: node.execution.error
        } : undefined,
        recentContext: node.messages.slice(-2).map((message) => ({
          role: message.role,
          excerpt: message.content.slice(0, 180)
        }))
      }));
    return JSON.stringify({
      description: "One visual workspace. Chat threads and real execution nodes share a persistent graph. Execution nodes are backed by provider sessions, not simulated cards.",
      activeNodeId: workspace.activeNodeId,
      totalNodeCount: workspace.nodes.length,
      includedRecentNodes: nodes.length,
      nodes,
      directedEdges: workspace.edges
    });
  }, [workspace.activeNodeId, workspace.nodes, workspace.edges]);

  useEffect(() => {
    if (sessions.length && (!activeId || !sessions.some((session) => session.id === activeId))) setActiveId(sessions[0].id);
  }, [activeId, sessions, setActiveId]);

  useEffect(() => {
    workspaceRef.current = workspace;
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
    const tts = new KokoroSpeechProvider(playback);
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
    ttsRef.current = tts;
    voiceControllerRef.current = voice;
    return () => {
      void voice.stop();
      tts.cancel();
      void tts.unload();
      void playback.close();
      playbackRef.current = null;
      ttsRef.current = null;
      voiceControllerRef.current = null;
    };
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
    void fetch("/api/config")
      .then((response) => response.json())
      .then((data) => setProviderConfigured(Boolean(data.llmConfigured)))
      .catch(() => setProviderConfigured(false));
    void runtimeClientRef.current.capabilities()
      .then(setExecutionCapabilities)
      .catch(() => setExecutionCapabilities(null));
    void refreshModels();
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
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not load models.");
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

  function commitWorkspace(updater: (previous: WorkspaceData) => WorkspaceData) {
    setWorkspace((previous) => {
      const next = updater(previous);
      workspaceRef.current = next;
      return next;
    });
  }

  function patchExecution(nodeId: string, patch: Partial<ExecutionRecord>) {
    commitWorkspace((previous) => ({
      ...previous,
      nodes: previous.nodes.map((node) => node.id === nodeId
        ? { ...node, execution: { ...node.execution, ...patch }, updatedAt: Date.now() }
        : node)
    }));
  }

  function appendExecutionLog(nodeId: string, message: string, level: "info" | "stdout" | "stderr" | "warning" | "error" = "info") {
    if (!message) return;
    commitWorkspace((previous) => ({
      ...previous,
      nodes: previous.nodes.map((node) => node.id === nodeId
        ? { ...node, updatedAt: Date.now(), execution: { ...node.execution, logs: [...node.execution.logs, makeExecutionLog(message, level)].slice(-240) } }
        : node)
    }));
  }

  function applyExecutionResult(nodeId: string, action: string, result: Record<string, any>) {
    commitWorkspace((previous) => ({
      ...previous,
      nodes: previous.nodes.map((node) => {
        if (node.id !== nodeId) return node;
        const current = node.execution || createExecutionRecord(node.kind);
        const metadata = { ...current.metadata };
        if (result.session && typeof result.session === "object") metadata.runtimeSession = result.session;
        if (result.metadata && typeof result.metadata === "object") Object.assign(metadata, result.metadata);
        if (typeof result.debuggerFullscreenUrl === "string") metadata.debuggerFullscreenUrl = result.debuggerFullscreenUrl;
        if (typeof result.url === "string") metadata.currentUrl = result.url;
        if (typeof result.title === "string") metadata.pageTitle = result.title;
        if (typeof result.text === "string") metadata.pageText = result.text;
        if (typeof result.screenshotBase64 === "string") metadata.screenshotDataUrl = "data:" + String(result.mimeType || "image/jpeg") + ";base64," + result.screenshotBase64;
        if (result.confirmationRequired && typeof result.command === "string") metadata.pendingCommand = result.command;
        else if (action === "terminal_run") delete metadata.pendingCommand;
        if (action !== "create") {
          metadata.lastActionStatus = result.status === "waiting" ? "waiting"
            : result.status === "failed" ? "failed"
            : result.status === "cancelled" ? "cancelled" : "completed";
          metadata.lastActionAt = Date.now();
        }
        const session = result.session && typeof result.session === "object" ? result.session as Record<string, unknown> : null;
        const sessionId = session ? String(session.sandboxId || session.browserSessionId || current.sessionId || "") : current.sessionId;
        let status = (result.status || current.status) as ExecutionState;
        if (node.kind === "terminal" && action === "terminal_run" && result.status === "completed") status = "running";
        const logs = [...current.logs];
        if (result.streamed !== true) {
          if (typeof result.output === "string" && result.output) logs.push(makeExecutionLog(result.output, "stdout"));
          else {
            if (typeof result.stdout === "string" && result.stdout) logs.push(makeExecutionLog(result.stdout, "stdout"));
            if (typeof result.stderr === "string" && result.stderr) logs.push(makeExecutionLog(result.stderr, "stderr"));
          }
        }
        if (typeof result.message === "string" && result.message) logs.push(makeExecutionLog(result.message, "info"));
        const outputData = result.result !== undefined ? result.result
          : (action === "terminal_run" || action === "browser_inspect" || action === "app_execute") ? result
          : current.outputData;
        return {
          ...node, updatedAt: Date.now(),
          execution: {
            ...current, status, sessionId, metadata, outputData,
            error: result.error || (result.confirmationRequired ? result.message || "Confirmation required." : null),
            logs: logs.slice(-240)
          }
        };
      })
    }));
  }

  async function createExecutionNode(
    kind: "terminal" | "browser" | "app",
    appId?: string,
    options: { focus?: boolean; x?: number; y?: number; name?: string } = {}
  ): Promise<{ nodeId: string; status: string; title: string; error?: string }> {
    const index = workspaceRef.current.nodes.length;
    const appNames: Record<string, string> = { github: "GitHub", gmail: "Gmail", whatsapp: "WhatsApp", youtube: "YouTube", drive: "Google Drive", canva: "Canva" };
    const title = options.name || (kind === "terminal" ? "Terminal" : kind === "browser" ? "Browser" : (appNames[appId || "github"] || "App"));
    const node = makeSession(title, kind, options.x ?? (180 + (index % 3) * 350), options.y ?? (150 + Math.floor(index / 3) * 245));
    node.execution = { ...createExecutionRecord(kind, appId), status: "initializing", taskId: crypto.randomUUID() };
    commitWorkspace((previous) => ({
      ...previous,
      nodes: [...previous.nodes, node],
      activeNodeId: options.focus === false ? previous.activeNodeId : node.id
    }));
    if (options.focus !== false) {
      setInspectorNodeId(node.id);
      setPanel(null);
      setProfileOpen(false);
    }
    setNodeCreateOpen(false);
    setExecutionBusyNodeId(node.id);
    appendExecutionLog(node.id, "Requesting " + (kind === "app" ? "application connector" : kind + " environment") + "…");
    try {
      const result = await runtimeClientRef.current.create({ nodeId: node.id, kind, appId, displayName: title });
      applyExecutionResult(node.id, "create", result);
      setNotice(title + " node created · " + String(result.status || "ready"));
      return { nodeId: node.id, status: String(result.status || "running"), title };
    } catch (error) {
      const e = error as Error & { code?: string };
      const waiting = ["provider_not_configured", "execution_gate_not_configured", "unauthorized", "integration_unavailable"].includes(String(e.code));
      patchExecution(node.id, { status: waiting ? "waiting" : "failed", error: e.message || "The execution environment could not be created." });
      appendExecutionLog(node.id, e.message || "The execution environment could not be created.", "error");
      setNotice(title + " node created, but its provider is unavailable.");
      return { nodeId: node.id, status: waiting ? "waiting" : "failed", title, error: e.message };
    } finally {
      setExecutionBusyNodeId(null);
    }
  }

  async function performNodeAction(nodeId: string, action: string, args: Record<string, unknown> = {}): Promise<Record<string, any>> {
    const node = workspaceRef.current.nodes.find((item) => item.id === nodeId);
    if (!node || !["terminal", "browser", "app"].includes(node.kind)) throw new Error("Execution node not found.");
    if (!executionToken) throw new Error("Enter the execution access token in Settings before using execution nodes.");
    const pendingDependencies = dependenciesForNode(workspaceRef.current.edges, nodeId)
      .filter((dependencyId) => {
        const source = workspaceRef.current.nodes.find((item) => item.id === dependencyId);
        return source?.execution.status !== "completed" && source?.execution.metadata.lastActionStatus !== "completed";
      });
    if (pendingDependencies.length) {
      const names = pendingDependencies.map((id) => workspaceRef.current.nodes.find((item) => item.id === id)?.title || id);
      throw new Error("Waiting for upstream node dependencies to complete: " + names.join(", "));
    }
    const session = (node.execution.metadata.runtimeSession || {}) as Record<string, unknown>;
    setExecutionBusyNodeId(nodeId);
    try {
      let streamed = false;
      const result = await runtimeClientRef.current.action({
        nodeId,
        kind: node.kind as "terminal" | "browser" | "app",
        session,
        action,
        args
      }, (event) => {
        const output = typeof event.text === "string" ? event.text : "";
        if (!output) return;
        streamed = true;
        appendExecutionLog(nodeId, output, event.stream === "stderr" ? "stderr" : "stdout");
      });
      applyExecutionResult(nodeId, action, streamed ? { ...result, streamed: true } : result);
      return result;
    } catch (error) {
      const e = error as Error & { code?: string };
      const waiting = ["provider_not_configured", "execution_gate_not_configured", "unauthorized", "integration_unavailable"].includes(String(e.code));
      patchExecution(nodeId, { status: waiting ? "waiting" : "failed", error: e.message || "Node operation failed." });
      appendExecutionLog(nodeId, e.message || "Node operation failed.", "error");
      throw error;
    } finally {
      setExecutionBusyNodeId(null);
    }
  }

  function saveExecutionToken() {
    writeExecutionToken(executionTokenInput);
    setExecutionToken(executionTokenInput.trim());
    setNotice(executionTokenInput.trim() ? "Execution token saved for this browser tab." : "Execution token cleared.");
  }

  async function executeWorkspaceTool(api: CanvasApi, call: ToolCall): Promise<unknown> {
    const args = parseToolArguments(call.arguments);
    switch (call.name) {
      case "workspace_create_node": {
        const kind = args.kind === "browser" || args.kind === "app" ? args.kind : "terminal";
        return createExecutionNode(kind, typeof args.appId === "string" ? args.appId : undefined, {
          focus: false,
          x: typeof args.x === "number" ? args.x : undefined,
          y: typeof args.y === "number" ? args.y : undefined,
          name: typeof args.name === "string" ? args.name : undefined
        });
      }
      case "workspace_connect_nodes": {
        const result = connectNodes(
          String(args.sourceNodeId || ""),
          String(args.destinationNodeId || ""),
          args.type === "data" || args.type === "reference" ? args.type : "dependency"
        );
        return result ? { connected: true, ...result } : { error: "The requested node connection was rejected." };
      }
      case "workspace_pass_output": {
        const sourceNodeId = String(args.sourceNodeId || "");
        const destinationNodeId = String(args.destinationNodeId || "");
        const current = workspaceRef.current;
        const source = current.nodes.find((node) => node.id === sourceNodeId);
        const destination = current.nodes.find((node) => node.id === destinationNodeId);
        if (!source || !destination) return { error: "Both source and destination nodes must exist." };
        const key = typeof args.key === "string" && args.key.trim() ? args.key.slice(0, 100) : "upstreamOutput";
        const output = source.execution.outputData;
        const edges = addDirectedEdge(current.edges, sourceNodeId, destinationNodeId, "data");
        commitWorkspace((previous) => ({
          ...previous,
          edges,
          nodes: previous.nodes.map((node) => node.id === destinationNodeId
            ? { ...node, execution: { ...node.execution, inputData: { ...node.execution.inputData, [key]: output }, logs: [...node.execution.logs, makeExecutionLog("Received data from " + source.title, "info")].slice(-240) } }
            : node)
        }));
        return { passed: true, sourceNodeId, destinationNodeId, key, output };
      }
      case "terminal_run":
        return performNodeAction(String(args.nodeId || ""), "terminal_run", { command: args.command, cwd: args.cwd, timeoutMs: args.timeoutMs });
      case "terminal_read":
        return performNodeAction(String(args.nodeId || ""), "terminal_read", {});
      case "terminal_input":
        return performNodeAction(String(args.nodeId || ""), "terminal_input", { input: args.input });
      case "workspace_inspect_node": {
        const node = workspaceRef.current.nodes.find((item) => item.id === String(args.nodeId || ""));
        if (!node) return { error: "Node not found." };
        return {
          id: node.id, title: node.title, kind: node.kind,
          status: node.execution.status, provider: node.execution.provider,
          inputData: node.execution.inputData, outputData: node.execution.outputData,
          error: node.execution.error, recentLogs: node.execution.logs.slice(-12)
        };
      }
      case "browser_navigate":
        return performNodeAction(String(args.nodeId || ""), "browser_navigate", { url: args.url });
      case "browser_inspect":
        return performNodeAction(String(args.nodeId || ""), "browser_inspect", {});
      case "browser_scroll":
        return performNodeAction(String(args.nodeId || ""), "browser_scroll", { amount: args.amount });
      case "browser_screenshot": {
        const result = await performNodeAction(String(args.nodeId || ""), "browser_screenshot", {});
        const { screenshotBase64, ...summary } = result;
        return { ...summary, screenshotCaptured: Boolean(screenshotBase64) };
      }
      case "browser_click":
        return performNodeAction(String(args.nodeId || ""), "browser_click", { selector: args.selector });
      case "browser_fill":
        return performNodeAction(String(args.nodeId || ""), "browser_fill", { selector: args.selector, value: args.value });
      case "app_execute":
        return performNodeAction(String(args.nodeId || ""), "app_execute", { operation: args.operation, owner: args.owner, repo: args.repo });
      default:
        return executeCanvasTool(api, call);
    }
  }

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
    if (!providerConfigured) {
      setNotice("Add OPENROUTER_API_KEY to the server environment before chatting.");
      setProfileTab("settings");
      setProfileOpen(true);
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
      for (let round = 0; round < 10; round += 1) {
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

        const parallelSafeNames = new Set([
          "workspace_create_node", "workspace_inspect_node",
          "terminal_run", "terminal_read", "terminal_input",
          "browser_navigate", "browser_inspect", "browser_scroll", "browser_screenshot", "browser_click", "browser_fill",
          "app_execute"
        ]);
        const targetIds = calls.map((call) => {
          try { return String(parseToolArguments(call.arguments).nodeId || ""); } catch { return ""; }
        }).filter(Boolean);
        const dependencyConflict = targetIds.some((sourceId) =>
          targetIds.some((destinationId) =>
            sourceId !== destinationId && hasDependencyPath(workspaceRef.current.edges, sourceId, destinationId)
          )
        );
        const canRunInParallel = calls.length > 1 &&
          calls.every((call) => parallelSafeNames.has(call.name)) &&
          targetIds.length === new Set(targetIds).size &&
          !dependencyConflict;
        const orderedCalls = [...calls];
        if (!canRunInParallel) {
          try {
            const graphOrder = topologicalNodeIds(workspaceRef.current.nodes.map((node) => node.id), workspaceRef.current.edges);
            const rank = new Map(graphOrder.map((nodeId, index) => [nodeId, index]));
            orderedCalls.sort((left, right) => {
              const leftId = (() => { try { return String(parseToolArguments(left.arguments).nodeId || ""); } catch { return ""; } })();
              const rightId = (() => { try { return String(parseToolArguments(right.arguments).nodeId || ""); } catch { return ""; } })();
              return (rank.get(leftId) ?? Number.MAX_SAFE_INTEGER) - (rank.get(rightId) ?? Number.MAX_SAFE_INTEGER);
            });
          } catch { /* Invalid cycles are rejected at connection time; keep tool order if legacy data is malformed. */ }
        }
        const executeOne = async (call: ToolCall) => {
          setNotice("Working on: " + call.name.replaceAll("_", " ") + "…");
          try { return { call, result: await executeWorkspaceTool(api, call) }; }
          catch (error) { return { call, result: { error: error instanceof Error ? error.message : "Workspace operation failed." } }; }
        };
        const results = canRunInParallel
          ? await Promise.all(calls.map(executeOne))
          : await (async () => {
              const output = [];
              for (const call of orderedCalls) output.push(await executeOne(call));
              return output;
            })();
        for (const item of results) {
          history.push({ role: "tool", tool_call_id: item.call.id, content: JSON.stringify(item.result) });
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
          const tts = ttsRef.current;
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
    if (kind === "terminal" || kind === "browser" || kind === "app") {
      void createExecutionNode(kind, kind === "app" ? "github" : undefined);
      return;
    }
    const index = workspaceRef.current.nodes.length;
    const title = kind === "project" ? "New project" : kind === "learning" ? "New learning" : "New chat";
    const node = makeSession(title, kind, 180 + (index % 3) * 350, 150 + Math.floor(index / 3) * 245);
    commitWorkspace((previous) => ({ ...previous, nodes: [...previous.nodes, node], activeNodeId: node.id }));
    setInspectorNodeId(null);
    setNodeCreateOpen(false);
    setPanel(workspaceMode === "chat" ? "assistant" : null);
    setNotice((kind === "learning" ? "Learning" : kind === "project" ? "Project" : "Chat") + " node created.");
  }

  function selectNode(id: string) {
    if (connectingFromId) {
      if (connectingFromId !== id) connectNodes(connectingFromId, id, "dependency");
      else setConnectingFromId(null);
      return;
    }
    const selected = workspaceRef.current.nodes.find((node) => node.id === id);
    setActiveId(id);
    if (selected && ["terminal", "browser", "app"].includes(selected.kind)) {
      setInspectorNodeId(id);
      setPanel(null);
    } else {
      setInspectorNodeId(null);
      setPanel(workspaceMode === "chat" ? "assistant" : null);
    }
  }

  function connectNodes(fromId: string, toId: string, type: EdgeType = "dependency"): { sourceNodeId: string; destinationNodeId: string; type: EdgeType } | null {
    if (fromId === toId) return null;
    const current = workspaceRef.current;
    const from = current.nodes.find((node) => node.id === fromId);
    const to = current.nodes.find((node) => node.id === toId);
    if (!from || !to) return null;
    try {
      const edges = addDirectedEdge(current.edges, fromId, toId, type);
      if (type === "dependency") topologicalNodeIds(current.nodes.map((node) => node.id), edges);
      const groupId = from.groupId || to.groupId || crypto.randomUUID();
      const mergeGroups = new Set([from.groupId, to.groupId].filter(Boolean));
      commitWorkspace((previous) => ({
        ...previous,
        edges,
        nodes: previous.nodes.map((node) => {
          const inGroup = node.id === fromId || node.id === toId || Boolean(node.groupId && mergeGroups.has(node.groupId));
          if (!inGroup) return node;
          return {
            ...node, groupId,
            connections: node.id === fromId ? Array.from(new Set([...node.connections, toId]))
              : node.id === toId ? Array.from(new Set([...node.connections, fromId])) : node.connections
          };
        })
      }));
      setConnectingFromId(null);
      setActiveId(toId);
      setNotice("Directed node connection created.");
      return { sourceNodeId: fromId, destinationNodeId: toId, type };
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "That connection is invalid.");
      return null;
    }
  }

  function removeEdge(edgeId: string) {
    commitWorkspace((previous) => ({ ...previous, edges: removeDirectedEdge(previous.edges, edgeId) }));
    setNotice("Connection removed.");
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
    // Removing a workspace window never terminates its underlying resource session.
    commitWorkspace((previous) => {
      const remaining = previous.nodes.filter((item) => item.id !== id);
      const nodes = remaining.length ? remaining : [makeSession("Start here", "chat", 180, 160)];
      const ids = new Set(nodes.map((item) => item.id));
      return {
        ...previous,
        nodes: nodes.map((item) => ({ ...item, connections: item.connections.filter((connected) => ids.has(connected)) })),
        edges: removeNodeEdges(previous.edges, id),
        activeNodeId: previous.activeNodeId === id ? nodes[0].id : previous.activeNodeId
      };
    });
    if (connectingFromId === id) setConnectingFromId(null);
    if (inspectorNodeId === id) setInspectorNodeId(null);
    setNotice("Workspace window removed. Any active resource session is left untouched.");
  }
  const activateCanvasTool = useCallback((type: string) => {
    const api = apiRef.current;
    if (!api?.setActiveTool) { pendingToolRef.current = type; setNotice("Connecting to the canvas tools…"); return; }
    try {
      api.setActiveTool({ type, locked: !["selection", "hand", "eraser"].includes(type) });
      setActiveTool(type);
      setNotice("");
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

  function beginNodeDrag(event: React.PointerEvent<HTMLDivElement>, node: Session) {
    if ((event.target as HTMLElement).closest("button")) return;
    dragNodeRef.current = {
      id: node.id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      nodeX: node.x, nodeY: node.y
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function moveNodeDrag(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragNodeRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = (event.clientX - drag.startX) / (viewTransform.zoom || 1);
    const dy = (event.clientY - drag.startY) / (viewTransform.zoom || 1);
    commitWorkspace((previous) => ({
      ...previous,
      nodes: previous.nodes.map((node) => node.id === drag.id
        ? { ...node, x: Math.round(drag.nodeX + dx), y: Math.round(drag.nodeY + dy), updatedAt: Date.now() }
        : node)
    }));
  }

  function endNodeDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (dragNodeRef.current?.pointerId === event.pointerId) dragNodeRef.current = null;
  }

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
              <div className="node-menu-divider"/>
              <button role="menuitem" onClick={() => createNode("terminal")}><Icon name="terminal"/><span><strong>Terminal</strong><small>{executionCapabilities?.providers?.terminal?.configured ? "E2B sandbox available" : "Requires E2B_API_KEY"}</small></span></button>
              <button role="menuitem" onClick={() => createNode("browser")}><Icon name="globe"/><span><strong>Browser</strong><small>{executionCapabilities?.providers?.browser?.configured ? "Browserbase available" : "Requires Browserbase credentials"}</small></span></button>
              <button role="menuitem" onClick={() => createNode("app")}><Icon name="app"/><span><strong>App · GitHub</strong><small>{executionCapabilities?.providers?.apps?.github?.configured ? "Read-only connector available" : "Requires GITHUB_TOKEN"}</small></span></button>
              <button role="menuitem" onClick={() => void createExecutionNode("app", "gmail")}><Icon name="app"/><span><strong>App · Gmail</strong><small>Connector unavailable until configured</small></span></button>
              <button role="menuitem" onClick={() => void createExecutionNode("app", "whatsapp")}><Icon name="app"/><span><strong>App · WhatsApp</strong><small>Connector unavailable until configured</small></span></button>
              <button role="menuitem" onClick={() => void createExecutionNode("app", "youtube")}><Icon name="app"/><span><strong>App · YouTube</strong><small>Connector unavailable until configured</small></span></button>
              <button role="menuitem" onClick={() => void createExecutionNode("app", "drive")}><Icon name="app"/><span><strong>App · Google Drive</strong><small>Connector unavailable until configured</small></span></button>
              <button role="menuitem" onClick={() => void createExecutionNode("app", "canva")}><Icon name="app"/><span><strong>App · Canva</strong><small>Connector unavailable until configured</small></span></button>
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
                        <span className={providerConfigured ? "connection-state online" : "connection-state"}>{providerConfigured ? "Connected" : "Not configured"}</span>
                      </div>
                      {!providerConfigured && (
                        <div className="configuration-warning">
                          Add <code>OPENROUTER_API_KEY</code> to the server environment, then restart or redeploy.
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
                    <div className="settings-card execution-settings-card">
                      <div className="setting-section-title">NODE EXECUTION ACCESS</div>
                      <div className="setting-row"><span>Server execution gate</span><strong>{executionCapabilities?.executionGateConfigured ? "Configured" : "Not configured"}</strong></div>
                      <label className="setting-label" htmlFor="execution-token">Execution access token</label>
                      <input id="execution-token" className="model-search" type="password" value={executionTokenInput}
                        onChange={(event) => setExecutionTokenInput(event.target.value)}
                        placeholder="Paste ESIRVIBE_EXECUTION_TOKEN"/>
                      <button className="refresh-models" onClick={saveExecutionToken}>Save for this tab</button>
                      <div className="model-footnote">Stored in session storage only. The same value must be set as ESIRVIBE_EXECUTION_TOKEN on the server.</div>
                      <div className="setting-row"><span>Terminal · E2B</span><strong>{executionCapabilities?.providers?.terminal?.configured ? "Configured" : "Missing key"}</strong></div>
                      <div className="setting-row"><span>Browser · Browserbase</span><strong>{executionCapabilities?.providers?.browser?.configured ? "Configured" : "Missing keys"}</strong></div>
                      <div className="setting-row"><span>GitHub connector</span><strong>{executionCapabilities?.providers?.apps?.github?.configured ? "Connected" : "Not configured"}</strong></div>
                      <p className="privacy-description">Provider keys remain on the server. Unsupported apps are displayed as unavailable and are never simulated.</p>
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
                    <div className="node-manager-intro">Conversations and resource windows share one continuous workspace.</div>
                    <div className="node-manager-actions">
                      <button className="new-session-button" onClick={() => createNode("chat")}><Icon name="plus"/> Chat</button>
                      <button className="new-session-button" onClick={() => createNode("project")}><Icon name="plus"/> Project</button>
                      <button className="new-session-button" onClick={() => createNode("learning")}><Icon name="plus"/> Learning</button>
                      <button className="new-session-button" onClick={() => createNode("terminal")}><Icon name="plus"/> Terminal</button>
                      <button className="new-session-button" onClick={() => createNode("browser")}><Icon name="plus"/> Browser</button>
                      <button className="new-session-button" onClick={() => createNode("app")}><Icon name="plus"/> App</button>
                    </div>
                    <div className="section-caption">ALL NODES · {sessions.length}</div>
                    <div className="session-list">
                      {sessions.slice().sort((x, y) => y.updatedAt - x.updatedAt).map((node) => (
                        <div key={node.id} className={(node.id === activeId ? "session-card selected" : "session-card") + (node.hidden ? " node-hidden" : "")}>
                          <button className="session-select" onClick={() => { if (node.hidden) toggleNodeHidden(node.id); selectNode(node.id); setProfileOpen(false); }}>
                            <span className="session-icon"><Icon name={node.kind === "learning" ? "spark" : node.kind === "project" ? "board" : "message"}/></span>
                            <span className="session-meta"><strong>{node.title}</strong><small>{node.kind.toUpperCase()} · {node.messages.length} messages · {node.hidden ? "Hidden" : "Visible"}{node.groupId ? " · Grouped" : ""}</small></span>
                          </button>
                          <button className="session-delete" title={node.hidden ? "Restore window" : "Minimise window"} onClick={() => toggleNodeHidden(node.id)}><Icon name={node.hidden ? "eye" : "eyeOff"}/></button>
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
            {visibleNodes.map((node) => {
              const resourceNode = ["terminal", "browser", "app"].includes(node.kind);
              const kindLabel = node.kind === "chat" ? "CONVERSATION"
                : node.kind === "project" ? "PROJECT"
                : node.kind === "learning" ? "RESEARCH"
                : node.kind === "terminal" ? "RESOURCE · TERMINAL"
                : node.kind === "browser" ? "RESOURCE · BROWSER" : "RESOURCE · APP";
              const kindIcon = node.kind === "chat" ? "message"
                : node.kind === "project" ? "board"
                : node.kind === "learning" ? "spark"
                : node.kind === "terminal" ? "terminal"
                : node.kind === "browser" ? "globe" : "app";
              const kindDescription = node.kind === "chat" ? "Intent and conversation"
                : node.kind === "project" ? "A focused work area"
                : node.kind === "learning" ? "Research and discovery"
                : node.kind === "terminal" ? "Isolated command environment"
                : node.kind === "browser" ? "Browser resource session" : "Connected application";
              const latestLog = node.execution.logs[node.execution.logs.length - 1];
              const latestMessage = [...node.messages].reverse().find((message) => message.content && message.content !== "…");
              const activity = node.execution.error || (resourceNode
                ? latestLog?.message || (node.execution.status === "idle" ? "Resource is ready to be used." : "No recent activity.")
                : latestMessage?.content || (node.kind === "chat" ? "Start with what you want to accomplish." : "This workspace is ready for your next step."));
              const statusLabel = node.execution.status === "initializing" ? "STARTING"
                : node.execution.status === "running" ? "RUNNING"
                : node.execution.status === "waiting" ? "WAITING"
                : node.execution.status === "completed" ? "COMPLETE"
                : node.execution.status === "failed" ? "FAILED"
                : node.execution.status === "cancelled" ? "STOPPED" : "READY";
              const resourceLabel = node.kind === "terminal" ? "E2B TERMINAL"
                : node.kind === "browser" ? "BROWSER SESSION"
                : node.kind === "app" ? String(node.execution.provider || "APP CONNECTOR").toUpperCase() : "";
              return <article key={node.id}
                className={"semantic-node node-window kind-" + node.kind + (node.id === activeId ? " selected" : "") + (resourceNode ? " execution-node" : "")}
                style={{ left: (node.x + viewTransform.scrollX) * zoom, top: (node.y + viewTransform.scrollY) * zoom, width: node.width || 264, transform: `scale(${zoom})` }}
                onClick={() => selectNode(node.id)} role="button" tabIndex={0}
                aria-label={`Open ${kindLabel.toLowerCase()} window ${node.title}`}
                onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectNode(node.id); } }}>
                <div className="semantic-node-head node-drag-handle"
                  onPointerDown={(event) => beginNodeDrag(event, node)}
                  onPointerMove={moveNodeDrag}
                  onPointerUp={endNodeDrag}
                  onPointerCancel={endNodeDrag}>
                  <span className="node-window-icon"><Icon name={kindIcon}/></span>
                  <span className="node-window-heading">
                    <span className="semantic-node-kind">{kindLabel}</span>
                    <small>{kindDescription}</small>
                  </span>
                  {resourceNode && <span className={"node-status-pill state-" + node.execution.status}>{statusLabel}</span>}
                  <span className="semantic-node-spacer"/>
                  <button title="Minimise window" aria-label={`Minimise ${node.title}`} onClick={(event) => { event.stopPropagation(); toggleNodeHidden(node.id); }}><Icon name="minimize"/></button>
                </div>
                <strong className="semantic-node-title" title={node.title}>{node.title}</strong>
                <div className="node-window-activity">
                  <span className={resourceNode ? "node-activity-light resource" : "node-activity-light"} />
                  <span title={activity}>{activity}</span>
                </div>
                <div className="node-window-meta">
                  <span>{resourceNode ? resourceLabel : `${node.messages.length} message${node.messages.length === 1 ? "" : "s"}`}</span>
                  <span>{node.id === activeId ? "IN FOCUS" : "WORKSPACE"}</span>
                </div>
                <div className="semantic-node-foot">
                  <span>{resourceNode ? "RESOURCE WINDOW" : "WORKSPACE WINDOW"}</span>
                  <button onClick={(event) => { event.stopPropagation(); selectNode(node.id); }}>{resourceNode ? "Inspect" : "Open"}</button>
                </div>
              </article>;
            })}

          </div>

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
            <span>{sessions.length} windows · {workspace.board.elements.length} objects · {status}</span>
          </div>

          {workspaceMode === "chat" && (
            <form className="quick-prompt" onSubmit={submitPrompt}>
              <div className="prompt-mark"><Icon name="spark"/></div>
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Tell eSirVibe what you want to accomplish…"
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

        {inspectorNode && ["terminal","browser","app"].includes(inspectorNode.kind) && (
          <ExecutionNodeInspector
            node={inspectorNode}
            onClose={() => setInspectorNodeId(null)}
            onAction={(action, args) => performNodeAction(inspectorNode.id, action, args || {})}
          />
        )}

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
