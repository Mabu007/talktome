export interface RuntimeTransport { request(path: string, init?: RequestInit): Promise<Response>; }
const TOKEN_KEY = "esirvibe.execution.token.v1";
export function readExecutionToken(): string {
  try { return sessionStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; }
}
export function writeExecutionToken(token: string): void {
  try { if (token.trim()) sessionStorage.setItem(TOKEN_KEY, token.trim()); else sessionStorage.removeItem(TOKEN_KEY); } catch { /* Remains locked. */ }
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
  async action(input: { nodeId: string; kind: "terminal" | "browser" | "app"; session: Record<string, unknown>; action: string; args?: Record<string, unknown> }): Promise<Record<string, any>> {
    return this.post("/api/nodes/action", input);
  }
  private async post(path: string, body: unknown): Promise<Record<string, any>> {
    const response = await this.transport.request(path, { method: "POST", body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({})) as Record<string, any>;
    if (!response.ok) {
      const error = new Error(data.error || ("Node runtime returned HTTP " + response.status + "."));
      (error as Error & { code?: string; status?: number }).code = data.code;
      (error as Error & { code?: string; status?: number }).status = response.status;
      throw error;
    }
    return data;
  }
}
