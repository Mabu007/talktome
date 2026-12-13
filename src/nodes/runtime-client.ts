export interface RuntimeTransport { request(path: string, init?: RequestInit): Promise<Response>; }
const TOKEN_KEY = "esirvibe.execution.token.v1";
export function readExecutionToken(): string {
  try { return sessionStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; }
}
export function writeExecutionToken(token: string): void {
  try {
    if (token.trim()) sessionStorage.setItem(TOKEN_KEY, token.trim());
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch { /* Execution remains locked when storage is unavailable. */ }
}
export class HttpRuntimeTransport implements RuntimeTransport {
  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", "Bearer " + readExecutionToken());
    if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    return fetch(path, { ...init, headers, cache: "no-store" });
  }
}
export class NodeRuntimeClient {
  constructor(private readonly transport: RuntimeTransport = new HttpRuntimeTransport()) {}
  async capabilities(): Promise<Record<string, any>> {
    const response = await fetch("/api/nodes/capabilities", { cache: "no-store" });
    if (!response.ok) throw new Error("Could not inspect node runtime capabilities.");
    return response.json();
  }
  async create(input: { nodeId: string; kind: "terminal" | "browser" | "app"; appId?: string; displayName?: string }): Promise<Record<string, any>> {
    return this.post("/api/nodes/create", input);
  }
  async action(
    input: { nodeId: string; kind: "terminal" | "browser" | "app"; session: Record<string, unknown>; action: string; args?: Record<string, unknown> },
    onEvent?: (event: Record<string, unknown>) => void
  ): Promise<Record<string, any>> {
    return this.post("/api/nodes/action", input, onEvent);
  }
  private async post(path: string, body: unknown, onEvent?: (event: Record<string, unknown>) => void): Promise<Record<string, any>> {
    const response = await this.transport.request(path, { method: "POST", body: JSON.stringify(body) });
    if (!response.ok) {
      const data = await response.json().catch(() => ({})) as Record<string, any>;
      const error = new Error(data.error || ("Node runtime returned HTTP " + response.status + "."));
      (error as Error & { code?: string; status?: number }).code = data.code;
      (error as Error & { code?: string; status?: number }).status = response.status;
      throw error;
    }
    if (response.headers.get("Content-Type")?.includes("application/x-ndjson")) {
      if (!response.body) throw new Error("The terminal stream returned no response body.");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      let result: Record<string, any> | null = null;
      const consume = (line: string) => {
        if (!line.trim()) return;
        const message = JSON.parse(line) as Record<string, any>;
        if (message.type === "event" && message.event && typeof message.event === "object") onEvent?.(message.event);
        else if (message.type === "result" && message.result && typeof message.result === "object") result = message.result;
        else if (message.type === "error") {
          const error = new Error(message.error || "The terminal command failed.");
          (error as Error & { code?: string }).code = message.code;
          throw error;
        }
      };
      try {
        while (true) {
          const { value, done } = await reader.read();
          pending += decoder.decode(value || new Uint8Array(), { stream: !done });
          const lines = pending.split("\n");
          pending = lines.pop() || "";
          for (const line of lines) consume(line);
          if (done) break;
        }
        if (pending.trim()) consume(pending);
      } catch (error) {
        await reader.cancel().catch(() => undefined);
        throw error;
      }
      if (!result) throw new Error("The terminal stream ended without a command result.");
      return result;
    }
    return response.json() as Promise<Record<string, any>>;
  }
}
