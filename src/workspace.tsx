import * as React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Excalidraw, convertToExcalidrawElements } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import "./workspace.css";

type CanvasApi = {
  getSceneElements: () => any[];
  getAppState: () => any;
  getFiles: () => Record<string, any>;
  updateScene: (data: any) => void;
  scrollToContent?: (elements?: any[], options?: any) => void;
};

type DisplayMessage = { role: "user" | "assistant"; content: string };
type LlmMessage = {
  role: "user" | "assistant" | "tool";
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }>;
};
type Session = {
  id: string;
  title: string;
  updatedAt: number;
  elements: any[];
  appState: Record<string, any>;
  files: Record<string, any>;
  messages: DisplayMessage[];
  history: LlmMessage[];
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
const MODEL_KEY = "talktome.workspace.model.v1";
const ExcalidrawCanvas = Excalidraw as React.ComponentType<any>;

function makeSession(title = "Untitled board"): Session {
  return {
    id: crypto.randomUUID(),
    title,
    updatedAt: Date.now(),
    elements: [],
    appState: {},
    files: {},
    messages: [],
    history: []
  };
}

function loadSessions(): Session[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(SESSION_KEY) || "[]");
    if (Array.isArray(parsed) && parsed.length) {
      return parsed.map((item: Partial<Session>) => ({
        ...makeSession(),
        ...item,
        elements: Array.isArray(item.elements) ? item.elements : [],
        appState: item.appState && typeof item.appState === "object" ? item.appState : {},
        files: item.files && typeof item.files === "object" ? item.files : {},
        messages: Array.isArray(item.messages) ? item.messages : [],
        history: Array.isArray(item.history) ? item.history : []
      })) as Session[];
    }
  } catch {
    // A corrupt local draft should not prevent the workspace from opening.
  }
  return [makeSession()];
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
    arrow: <><path d="M5 12h14m-6-6 6 6-6 6"/></>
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

async function streamCompletion(
  history: LlmMessage[],
  model: string,
  signal: AbortSignal,
  onEvent: (event: Record<string, any>) => void
): Promise<void> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages: history }),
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
  const [sessions, setSessions] = useState<Session[]>(loadSessions);
  const [activeId, setActiveId] = useState("");
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [selectedModel, setSelectedModel] = useState(readModelPreference);
  const [providerConfigured, setProviderConfigured] = useState(false);
  const [panel, setPanel] = useState<"assistant" | "sessions" | "settings" | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("Saved locally");
  const [notice, setNotice] = useState("");
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const apiRef = useRef<CanvasApi | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const persistTimer = useRef<number | null>(null);
  const lastSceneRef = useRef<any>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const activeSession = sessions.find((session) => session.id === activeId) || sessions[0];

  useEffect(() => {
    if (sessions.length && (!activeId || !sessions.some((session) => session.id === activeId))) {
      setActiveId(sessions[0].id);
    }
  }, [activeId, sessions]);

  const updateSession = useCallback((id: string, updater: (session: Session) => Session) => {
    setSessions((previous) => previous.map((session) => session.id === id ? updater(session) : session));
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(sessions));
      setStatus("Saved locally");
    } catch {
      setStatus("Storage full");
    }
  }, [sessions]);

  useEffect(() => {
    if (!activeSession) return;
    try {
      localStorage.setItem(MODEL_KEY, selectedModel);
    } catch {
      // Preferences are optional when storage is disabled.
    }
  }, [selectedModel, activeSession]);

  useEffect(() => {
    void fetch("/api/config")
      .then((response) => response.json())
      .then((data) => setProviderConfigured(Boolean(data.llmConfigured)))
      .catch(() => setProviderConfigured(false));
    void refreshModels();
  }, []);

  useEffect(() => {
    if (!apiRef.current || !activeSession) return;
    apiRef.current.updateScene({
      elements: activeSession.elements || [],
      appState: activeSession.appState || {},
      files: activeSession.files || {}
    });
    window.setTimeout(() => apiRef.current?.scrollToContent?.(activeSession.elements || [], { fitToContent: true }), 80);
    lastSceneRef.current = activeSession.id;
  }, [activeId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [activeSession?.messages, panel]);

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
      api.updateScene({
        elements: activeSession.elements || [],
        appState: activeSession.appState || {},
        files: activeSession.files || {}
      });
    }
  }, [activeId]);

  const onCanvasChange = useCallback((elements: any[], appState: any, files: Record<string, any>) => {
    if (!activeSession) return;
    const safeAppState = {
      viewBackgroundColor: appState.viewBackgroundColor,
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
    if (persistTimer.current) window.clearTimeout(persistTimer.current);
    setStatus("Saving…");
    persistTimer.current = window.setTimeout(() => {
      updateSession(activeSession.id, (session) => ({
        ...session,
        updatedAt: Date.now(),
        elements,
        appState: safeAppState,
        files
      }));
    }, 500);
  }, [activeSession?.id, updateSession]);

  const addActivityMessage = (text: string) => {
    if (!activeSession) return;
    updateSession(activeSession.id, (session) => ({
      ...session,
      messages: [...session.messages, { role: "assistant", content: text }]
    }));
  };

  async function submitPrompt(event?: React.FormEvent) {
    event?.preventDefault();
    const prompt = draft.trim();
    if (!prompt || busy || !activeSession) return;
    const api = apiRef.current;
    if (!api) {
      setNotice("The whiteboard is still loading. Try again in a moment.");
      return;
    }
    if (!providerConfigured) {
      setNotice("Add OPENROUTER_API_KEY to the server environment before chatting.");
      setPanel("settings");
      return;
    }

    setDraft("");
    setPanel("assistant");
    setBusy(true);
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
      updatedAt: Date.now(),
      messages: [...session.messages, { role: "user", content: prompt }, { role: "assistant", content: "…" }],
      history
    }));

    let completed = false;
    try {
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
        });

        if (controller.signal.aborted) return;
        if (!calls.length) {
          if (responseText) {
            history.push({ role: "assistant", content: responseText });
          } else {
            updateSession(currentId, (session) => ({
              ...session,
              messages: session.messages.filter((message, index) =>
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
        });
        if (responseText) {
          history.push({ role: "assistant", content: responseText });
          addActivityMessage(responseText);
        }
      }
      updateSession(currentId, (session) => ({ ...session, history, updatedAt: Date.now() }));
      setNotice("");
    } catch (error) {
      if (!controller.signal.aborted) {
        setNotice(error instanceof Error ? error.message : "Something went wrong.");
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  }

  function stopGeneration() {
    abortRef.current?.abort();
    setBusy(false);
    setNotice("Stopped.");
  }

  function createSession() {
    const session = makeSession();
    setSessions((previous) => [session, ...previous]);
    setActiveId(session.id);
    setPanel("assistant");
    setNotice("New workspace created.");
  }

  function deleteSession(id: string) {
    if (sessions.length === 1) {
      const replacement = makeSession();
      setSessions([replacement]);
      setActiveId(replacement.id);
      return;
    }
    const remaining = sessions.filter((session) => session.id !== id);
    setSessions(remaining);
    if (activeId === id) setActiveId(remaining[0].id);
  }

  function exportBoard() {
    if (!apiRef.current) return;
    const api = apiRef.current;
    const data = {
      type: "excalidraw",
      version: 2,
      source: "talktome-workspace",
      elements: api.getSceneElements(),
      appState: { viewBackgroundColor: api.getAppState().viewBackgroundColor },
      files: api.getFiles()
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = (activeSession?.title || "talktome-board").replace(/[^a-z0-9-_]+/gi, "-") + ".excalidraw";
    anchor.click();
    URL.revokeObjectURL(url);
    setNotice("Board exported.");
  }

  function importBoard(file?: File) {
    if (!file || !apiRef.current) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result));
        if (!Array.isArray(data.elements)) throw new Error("This file is not an Excalidraw scene.");
        apiRef.current?.updateScene({
          elements: data.elements,
          appState: data.appState || {},
          files: data.files || {}
        });
        setNotice("Board imported.");
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "Could not import this board.");
      }
    };
    reader.readAsText(file);
  }

  const filteredModels = useMemo(() => {
    const query = modelSearch.trim().toLowerCase();
    if (!query) return models;
    return models.filter((model) => (model.name + " " + model.id).toLowerCase().includes(query));
  }, [models, modelSearch]);

  return (
    <main className="workspace-shell">
      <header className="app-bar">
        <div className="brand-lockup">
          <div className="brand-mark">t</div>
          <span className="brand-name">talk<span>to</span>me</span>
          <span className="brand-divider" />
          <span className="product-label">WORKSPACE</span>
        </div>
        <div className="document-title">
          <input
            aria-label="Board title"
            value={activeSession?.title || "Untitled board"}
            onChange={(event) => activeSession && updateSession(activeSession.id, (session) => ({ ...session, title: event.target.value }))}
            maxLength={80}
          />
          <span className="save-state"><i />{status}</span>
        </div>
        <nav className="app-actions" aria-label="Workspace tools">
          <button className={panel === "sessions" ? "nav-action active" : "nav-action"} onClick={() => setPanel(panel === "sessions" ? null : "sessions")}>
            <Icon name="layers"/> <span>Sessions</span>
          </button>
          <button className={panel === "assistant" ? "nav-action active" : "nav-action"} onClick={() => setPanel(panel === "assistant" ? null : "assistant")}>
            <Icon name="spark"/> <span>AI assistant</span>
          </button>
          <button className={panel === "settings" ? "nav-action active" : "nav-action"} onClick={() => setPanel(panel === "settings" ? null : "settings")}>
            <Icon name="settings"/> <span>Settings</span>
          </button>
          <button className="export-button" onClick={exportBoard} title="Export Excalidraw file">
            <Icon name="download"/> <span>Export</span>
          </button>
          <label className="import-button" title="Import Excalidraw file">
            <Icon name="file"/> <span>Import</span>
            <input type="file" accept=".excalidraw,.json,application/json" onChange={(event) => importBoard(event.target.files?.[0])}/>
          </label>
        </nav>
      </header>

      <section className="work-area">
        <div className="board-stage">
          <div className="board-canvas">
            <ExcalidrawCanvas
              excalidrawAPI={onCanvasReady}
              onExcalidrawAPI={onCanvasReady}
              onChange={onCanvasChange}
              theme="light"
              langCode="en"
              name={activeSession?.title || "Untitled board"}
              initialData={{
                elements: activeSession?.elements || [],
                appState: { viewBackgroundColor: "#ffffff", ...(activeSession?.appState || {}) },
                files: activeSession?.files || {}
              }}
            />
          </div>
          <div className="board-context">
            <span className="context-dot" />
            <span>INFINITE CANVAS</span>
            <span className="context-divider">/</span>
            <span>{activeSession?.elements.length || 0} objects</span>
          </div>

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
          {notice && <div className="toast-notice" role="status">{notice}</div>}
        </div>

        {panel && (
          <aside className="side-panel">
            <div className="side-panel-header">
              <div>
                <div className="panel-kicker">{panel === "assistant" ? "YOUR AI WORKSPACE" : panel === "sessions" ? "YOUR WORKSPACES" : "PREFERENCES"}</div>
                <h2>{panel === "assistant" ? "Assistant" : panel === "sessions" ? "Sessions" : "Settings"}</h2>
              </div>
              <button className="close-panel" onClick={() => setPanel(null)} aria-label="Close panel"><Icon name="close"/></button>
            </div>

            {panel === "assistant" && (
              <>
                <div className="assistant-intro">
                  <div className="assistant-avatar"><Icon name="spark"/></div>
                  <div><strong>Ready to work with you</strong><p>Ask a question or ask me to build something on the board.</p></div>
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
                  {(activeSession?.messages || []).map((message, index) => (
                    <div className={"chat-message " + (message.role === "user" ? "from-user" : "from-assistant")} key={index}>
                      <div className="message-role">{message.role === "user" ? "YOU" : "TALKToME"}</div>
                      <div className="message-text">{message.content}</div>
                    </div>
                  ))}
                  {busy && <div className="thinking-indicator"><span/><span/><span/> Working on it</div>}
                  <div ref={messagesEndRef}/>
                </div>
                <div className="panel-composer">
                  <form onSubmit={submitPrompt}>
                    <textarea
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      placeholder="Ask, plan, learn or create…"
                      rows={2}
                      disabled={busy}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault();
                          void submitPrompt();
                        }
                      }}
                    />
                    <div className="composer-bottom">
                      <span>AI can draw and edit your board</span>
                      {busy
                        ? <button type="button" onClick={stopGeneration} className="send-message stop">Stop</button>
                        : <button type="submit" disabled={!draft.trim()} className="send-message"><Icon name="send"/> Send</button>}
                    </div>
                  </form>
                </div>
              </>
            )}

            {panel === "sessions" && (
              <div className="sessions-content">
                <button className="new-session-button" onClick={createSession}><Icon name="plus"/> New workspace</button>
                <div className="section-caption">RECENT WORKSPACES</div>
                <div className="session-list">
                  {sessions.slice().sort((a, b) => b.updatedAt - a.updatedAt).map((session) => (
                    <div key={session.id} className={session.id === activeId ? "session-card selected" : "session-card"}>
                      <button className="session-select" onClick={() => { setActiveId(session.id); setPanel("assistant"); }}>
                        <span className="session-icon"><Icon name="board"/></span>
                        <span className="session-meta"><strong>{session.title || "Untitled board"}</strong><small>{new Date(session.updatedAt).toLocaleDateString()} · {session.elements.length} objects</small></span>
                      </button>
                      <button className="session-delete" title="Delete workspace" onClick={() => deleteSession(session.id)}><Icon name="trash"/></button>
                    </div>
                  ))}
                </div>
                <p className="storage-note">Sessions are currently saved in this browser on this device.</p>
              </div>
            )}

            {panel === "settings" && (
              <div className="settings-content">
                <div className="settings-card">
                  <div className="settings-card-title"><span className="provider-mark">O</span><div><strong>OpenRouter</strong><small>AI model provider</small></div><span className={providerConfigured ? "connection-state online" : "connection-state"}>{providerConfigured ? "Connected" : "Not configured"}</span></div>
                  {!providerConfigured && (
                    <div className="configuration-warning">
                      Add <code>OPENROUTER_API_KEY</code> to your server-side <code>.env</code> file (or Vercel environment variables), then restart or redeploy.
                    </div>
                  )}
                  <label className="setting-label" htmlFor="model-search">Find a model</label>
                  <input id="model-search" className="model-search" value={modelSearch} onChange={(event) => setModelSearch(event.target.value)} placeholder="Search model name or provider…" />
                  <label className="setting-label" htmlFor="model-select">Active language model</label>
                  <select id="model-select" className="model-select" value={selectedModel} onChange={(event) => setSelectedModel(event.target.value)}>
                    {selectedModel && !models.some((model) => model.id === selectedModel) && <option value={selectedModel}>{selectedModel}</option>}
                    {filteredModels.map((model) => <option key={model.id} value={model.id}>{model.name} · {model.id}</option>)}
                  </select>
                  <div className="model-footnote">{models.length} tool-capable models available in the catalogue. Model availability and tool support can vary by provider.</div>
                  <button className="refresh-models" onClick={() => void refreshModels()} disabled={loadingModels}>
                    {loadingModels ? "Refreshing catalogue…" : "Refresh model catalogue"}
                  </button>
                </div>
                <div className="settings-card">
                  <div className="setting-section-title">WORKSPACE</div>
                  <div className="setting-row"><span>Autosave</span><strong>On · this browser</strong></div>
                  <div className="setting-row"><span>Whiteboard engine</span><strong>Excalidraw</strong></div>
                  <div className="setting-row"><span>Agent tools</span><strong>Canvas function calling</strong></div>
                </div>
                <div className="settings-card">
                  <div className="setting-section-title">PRIVACY & SECURITY</div>
                  <p className="privacy-description">Your OpenRouter key stays on the server. Board content and chat messages are sent to the selected model when you use the assistant. Local sessions stay in this browser until you add account-based storage.</p>
                </div>
              </div>
            )}
          </aside>
        )}
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
