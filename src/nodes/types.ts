export type NodeKind = "chat" | "project" | "learning" | "terminal" | "browser" | "app";
export type ExecutionState = "idle" | "initializing" | "running" | "waiting" | "completed" | "failed" | "cancelled";
export type ExecutionLogLevel = "info" | "stdout" | "stderr" | "warning" | "error";
export interface ExecutionLogEntry { id: string; at: number; level: ExecutionLogLevel; message: string; }
export interface ExecutionRecord {
  status: ExecutionState;
  taskId: string | null;
  inputData: Record<string, unknown>;
  outputData: unknown;
  sessionId: string | null;
  provider: string | null;
  logs: ExecutionLogEntry[];
  error: string | null;
  permissions: { terminal: "sandboxed" | "disabled"; browser: "remote" | "disabled"; destructiveActionsRequireApproval: boolean };
  metadata: Record<string, unknown>;
}
export type EdgeType = "dependency" | "data" | "reference";
export interface WorkspaceEdge {
  id: string;
  sourceNodeId: string;
  destinationNodeId: string;
  sourceHandle: "output";
  destinationHandle: "input";
  type: EdgeType;
  data?: Record<string, unknown>;
  createdAt: number;
}
export interface RuntimeSessionReference {
  provider: "e2b" | "browserbase" | "github" | "none";
  sandboxId?: string;
  processId?: number;
  browserSessionId?: string;
  appId?: string;
  expiresAt?: string;
  metadata?: Record<string, unknown>;
}
export function createExecutionRecord(kind: NodeKind, appId?: string): ExecutionRecord {
  const provider = kind === "terminal" ? "e2b" : kind === "browser" ? "browserbase" : kind === "app" ? (appId || "unconfigured") : null;
  return {
    status: "idle", taskId: null, inputData: {}, outputData: null, sessionId: null, provider, logs: [], error: null,
    permissions: {
      terminal: kind === "terminal" ? "sandboxed" : "disabled",
      browser: kind === "browser" ? "remote" : "disabled",
      destructiveActionsRequireApproval: true
    },
    metadata: kind === "app" && appId ? { appId } : {}
  };
}
export function makeExecutionLog(message: string, level: ExecutionLogLevel = "info"): ExecutionLogEntry {
  return { id: crypto.randomUUID(), at: Date.now(), level, message: message.slice(0, 4000) };
}
