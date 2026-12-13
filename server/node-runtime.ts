import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

const MAX_BODY = 256 * 1024;
const DEFAULT_EGRESS = ["github.com", "api.github.com", "raw.githubusercontent.com", "codeload.github.com", "registry.npmjs.org", "npmjs.com", "nodejs.org"];
type RuntimeKind = "terminal" | "browser" | "app";
type RuntimeAction =
  | "terminal_input" | "terminal_run" | "terminal_read" | "terminal_resize" | "terminal_close" | "terminal_pause" | "terminal_resume"
  | "browser_view" | "browser_navigate" | "browser_click" | "browser_fill" | "browser_scroll" | "browser_inspect" | "browser_screenshot" | "browser_close"
  | "app_inspect" | "app_execute";
export interface ExecutionProviderAdapter {
  readonly id: string;
  create(input: Record<string, unknown>): Promise<Record<string, unknown>>;
  execute(
    session: Record<string, unknown>,
    action: RuntimeAction,
    args: Record<string, unknown>,
    onEvent?: (event: Record<string, unknown>) => void
  ): Promise<Record<string, unknown>>;
}
function sendJson(response: ServerResponse, status: number, value: unknown): void {
  if (response.headersSent || response.writableEnded) return;
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  response.end(JSON.stringify(value));
}
async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []; let total = 0;
  for await (const chunk of request) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); total += data.length;
    if (total > MAX_BODY) throw new Error("Node request body is too large.");
    chunks.push(data);
  }
  const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Node request must be a JSON object.");
  return parsed as Record<string, unknown>;
}
function authorised(request: IncomingMessage): boolean {
  const expected = process.env.ESIRVIBE_EXECUTION_TOKEN || "";
  const authorization = request.headers.authorization || "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!expected || !supplied) return false;
  const left = Buffer.from(expected), right = Buffer.from(supplied);
  return left.length === right.length && timingSafeEqual(left, right);
}
function redactSecrets(value: string): string {
  let result = value;
  for (const [key, secret] of Object.entries(process.env)) {
    if (!secret || secret.length < 8 || !/(KEY|TOKEN|SECRET|PASSWORD)/i.test(key)) continue;
    result = result.replaceAll(secret, "[REDACTED]");
  }
  return result;
}
function stringArg(value: unknown, fallback = "", max = 4000): string {
  return typeof value === "string" ? value.slice(0, max) : fallback;
}
function intArg(value: unknown, fallback: number, min: number, max: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.floor(number))) : fallback;
}
function isDangerousCommand(command: string): boolean {
  return [
    /(^|[;&|]\s*)sudo\b/i, /\b(rm|rmdir)\b/i, /\bmkfs(\.|\s|$)/i,
    /\bdd\s+if=/i, /\b(shutdown|reboot|poweroff|halt)\b/i, /:\s*\(\s*\)\s*\{/,
    /\b(chmod|chown)\b/i, /\bmount\s+\/dev\//i,
    /\b(kill|pkill)\b/i, /\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f)/i,
    /\b(curl|wget)\b[^;\n|]*\|\s*(ba)?sh\b/i, /\bnpm\s+publish\b/i
  ].some((pattern) => pattern.test(command));
}
function publicHttpUrl(raw: string): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("Enter a valid http or https URL."); }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only http and https URLs are allowed.");
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") ||
      host === "169.254.169.254" || host === "metadata.google.internal" || host === "::1" || host === "0.0.0.0" ||
      host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:")) {
    throw new Error("Private and local network destinations are blocked by the browser node.");
  }
  const octets = host.split(".");
  if (octets.length === 4 && octets.every((item) => /^\d{1,3}$/.test(item))) {
    const parts = octets.map(Number);
    if (parts.some((part) => part > 255) || parts[0] === 10 || parts[0] === 127 || parts[0] === 0 ||
        (parts[0] === 169 && parts[1] === 254) || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
        (parts[0] === 192 && parts[1] === 168) || (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127)) {
      throw new Error("Private and local network destinations are blocked by the browser node.");
    }
  }
  return url;
}
function allowedEgress(): string[] {
  const value = process.env.E2B_ALLOWED_EGRESS;
  return value ? value.split(",").map((item) => item.trim()).filter(Boolean).slice(0, 80) : DEFAULT_EGRESS;
}

class E2BTerminalProvider implements ExecutionProviderAdapter {
  readonly id = "e2b";
  async create(): Promise<Record<string, unknown>> {
    if (!process.env.E2B_API_KEY) throw Object.assign(new Error("Terminal provider is not configured. Add E2B_API_KEY on the server."), { code: "provider_not_configured" });
    const { Sandbox } = await import("e2b");
    const sandbox = await Sandbox.create({ timeoutMs: 60 * 60 * 1000, network: { allowOut: allowedEgress() } } as any);
    const firstOutput: string[] = [];
    const pty = await sandbox.pty.create({
      cols: 100, rows: 28, cwd: "/home/user", timeoutMs: 20_000,
      onData: (data: Uint8Array) => { firstOutput.push(new TextDecoder().decode(data)); }
    });
    await pty.disconnect().catch(() => undefined);
    return {
      status: "running", provider: this.id,
      session: { provider: this.id, sandboxId: sandbox.sandboxId, processId: pty.pid, cwd: "/home/user" },
      output: redactSecrets(firstOutput.join("").slice(-16000)),
      message: "Isolated Linux shell created."
    };
  }
  async execute(
    session: Record<string, unknown>,
    action: RuntimeAction,
    args: Record<string, unknown>,
    onEvent?: (event: Record<string, unknown>) => void
  ): Promise<Record<string, unknown>> {
    const sandboxId = stringArg(session.sandboxId, "", 200);
    const pid = intArg(session.processId, 0, 1, 2147483647);
    if (!sandboxId || !pid) throw new Error("Terminal session reference is missing. Recreate this terminal node.");
    const { Sandbox } = await import("e2b");
    const sandbox = await Sandbox.connect(sandboxId);
    switch (action) {
      case "terminal_input": {
        const input = stringArg(args.input, "", 8000);
        if (!input) throw new Error("Terminal input is empty.");
        await sandbox.pty.sendInput(pid, new TextEncoder().encode(input));
        return { status: "running", sent: true };
      }
      case "terminal_resize":
        await sandbox.pty.resize(pid, { cols: intArg(args.cols, 100, 40, 240), rows: intArg(args.rows, 28, 12, 100) });
        return { status: "running", resized: true };
      case "terminal_read": {
        const chunks: string[] = [];
        const attached = await sandbox.pty.connect(pid, { timeoutMs: 8000, onData: (data: Uint8Array) => { chunks.push(new TextDecoder().decode(data)); } });
        await new Promise((resolve) => setTimeout(resolve, intArg(args.waitMs, 900, 100, 1800)));
        await attached.disconnect().catch(() => undefined);
        return { status: "running", output: redactSecrets(chunks.join("").slice(-16000)) };
      }
      case "terminal_run": {
        const command = stringArg(args.command, "", 6000).trim();
        if (!command) throw new Error("A shell command is required.");
        if (isDangerousCommand(command) && args.confirmed !== true) {
          return { status: "waiting", confirmationRequired: true, command, message: "This command can make destructive or privileged changes. Confirm it explicitly in the terminal inspector before execution." };
        }
        const stdout: string[] = [], stderr: string[] = [];
        const cwd = stringArg(args.cwd, stringArg(session.cwd, "/home/user", 300), 300);
        const result = await sandbox.commands.run(command, {
          cwd, timeoutMs: intArg(args.timeoutMs, 25000, 1000, 30000),
          onStdout: (chunk: string) => {
            stdout.push(chunk);
            onEvent?.({ stream: "stdout", text: redactSecrets(chunk) });
          },
          onStderr: (chunk: string) => {
            stderr.push(chunk);
            onEvent?.({ stream: "stderr", text: redactSecrets(chunk) });
          },
          retainOutput: true
        } as any);
        const out = redactSecrets((stdout.join("") || result.stdout || "").slice(-24000));
        const err = redactSecrets((stderr.join("") || result.stderr || "").slice(-12000));
        return { status: "completed", exitCode: result.exitCode, stdout: out, stderr: err, output: [out, err].filter(Boolean).join("\n"), cwd };
      }
      case "terminal_close":
        await sandbox.pty.kill(pid).catch(() => false);
        await sandbox.kill().catch(() => undefined);
        return { status: "cancelled", closed: true };
      case "terminal_pause":
        await sandbox.pause();
        return { status: "waiting", paused: true };
      case "terminal_resume":
        await Sandbox.connect(sandboxId);
        return { status: "running", resumed: true };
      default:
        throw new Error("Unsupported terminal action.");
    }
  }
}

class BrowserbaseProvider implements ExecutionProviderAdapter {
  readonly id = "browserbase";
  async create(): Promise<Record<string, unknown>> {
    if (!process.env.BROWSERBASE_API_KEY || !process.env.BROWSERBASE_PROJECT_ID) {
      throw Object.assign(new Error("Browser provider is not configured. Add BROWSERBASE_API_KEY and BROWSERBASE_PROJECT_ID on the server."), { code: "provider_not_configured" });
    }
    const { default: Browserbase } = await import("@browserbasehq/sdk");
    const client = new Browserbase({ apiKey: process.env.BROWSERBASE_API_KEY });
    const session = await client.sessions.create({
      projectId: process.env.BROWSERBASE_PROJECT_ID, keepAlive: true, api_timeout: 21600,
      browserSettings: { recordSession: true, logSession: true, viewport: { width: 1365, height: 900 } }
    });
    const live = await client.sessions.debug(session.id);
    return {
      status: "running", provider: this.id,
      session: { provider: this.id, browserSessionId: session.id },
      metadata: { currentUrl: "about:blank", debuggerFullscreenUrl: live.debuggerFullscreenUrl, expiresAt: session.expiresAt }
    };
  }
  async execute(session: Record<string, unknown>, action: RuntimeAction, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sessionId = stringArg(session.browserSessionId, "", 200);
    if (!sessionId) throw new Error("Browser session reference is missing. Recreate this browser node.");
    const { default: Browserbase } = await import("@browserbasehq/sdk");
    const client = new Browserbase({ apiKey: process.env.BROWSERBASE_API_KEY });
    if (action === "browser_close") {
      await client.sessions.update(sessionId, { status: "REQUEST_RELEASE" } as any);
      return { status: "cancelled", closed: true };
    }
    if (action === "browser_view") {
      const live = await client.sessions.debug(sessionId);
      return { status: "running", debuggerFullscreenUrl: live.debuggerFullscreenUrl, pages: live.pages };
    }
    const remote = await client.sessions.retrieve(sessionId);
    if (!remote.connectUrl) throw new Error("Browserbase no longer exposes a connection URL for this session.");
    const { chromium } = await import("playwright-core");
    const browser = await chromium.connectOverCDP(remote.connectUrl);
    try {
      const context = browser.contexts()[0] || await browser.newContext();
      const pages = context.pages();
      const page = pages[0] || await context.newPage();
      switch (action) {
        case "browser_navigate": {
          const url = publicHttpUrl(stringArg(args.url, "", 2048));
          await page.goto(url.toString(), { waitUntil: "domcontentloaded", timeout: 30000 });
          return { status: "running", url: page.url(), title: await page.title() };
        }
        case "browser_click": {
          const selector = stringArg(args.selector, "", 500);
          if (!selector) throw new Error("A CSS selector is required.");
          await page.locator(selector).first().click({ timeout: 10000 });
          return { status: "running", url: page.url(), title: await page.title() };
        }
        case "browser_fill": {
          const selector = stringArg(args.selector, "", 500);
          if (!selector) throw new Error("A CSS selector is required.");
          await page.locator(selector).first().fill(stringArg(args.value, "", 5000), { timeout: 10000 });
          return { status: "running", filled: selector, url: page.url() };
        }
        case "browser_scroll":
          await page.evaluate((amount: number) => window.scrollBy(0, amount), intArg(args.amount, 650, -8000, 8000));
          return { status: "running", url: page.url() };
        case "browser_screenshot": {
          const screenshot = await page.screenshot({ type: "jpeg", quality: 55, fullPage: false });
          return { status: "running", mimeType: "image/jpeg", screenshotBase64: screenshot.toString("base64") };
        }
        case "browser_inspect": {
          const title = await page.title(), url = page.url();
          const text = await page.locator("body").innerText({ timeout: 8000 }).catch(() => "");
          return {
            status: "running", url, title, text: redactSecrets(text).slice(0, 18000),
            tabs: await Promise.all(context.pages().map(async (item) => ({ url: item.url(), title: await item.title().catch(() => "") })))
          };
        }
        default:
          throw new Error("Unsupported browser action.");
      }
    } finally {
      await browser.close().catch(() => undefined);
    }
  }
}

class AppProvider implements ExecutionProviderAdapter {
  readonly id = "apps";
  async create(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const appId = stringArg(input.appId, "", 80).toLowerCase();
    if (!appId) throw new Error("Choose an application for this App node.");
    const available = appId === "github" && Boolean(process.env.GITHUB_TOKEN);
    const names: Record<string, string> = { github: "GitHub", gmail: "Gmail", whatsapp: "WhatsApp", youtube: "YouTube", drive: "Google Drive", canva: "Canva" };
    return {
      status: available ? "idle" : "waiting", provider: available ? "github" : "unavailable",
      session: { provider: available ? "github" : "none", appId },
      metadata: {
        appId, appName: names[appId] || appId, connected: available,
        supportedOperations: available ? ["get_repository", "list_issues", "list_workflows"] : [],
        limitation: available ? null : (names[appId] || appId) + " integration is not configured in this deployment."
      }
    };
  }
  async execute(session: Record<string, unknown>, action: RuntimeAction, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const appId = stringArg(session.appId, "", 80).toLowerCase();
    if (action === "app_inspect") return this.create({ appId });
    if (appId !== "github" || !process.env.GITHUB_TOKEN) {
      throw Object.assign(new Error((appId || "This") + " app integration is unavailable. No authorized connector is configured."), { code: "integration_unavailable" });
    }
    if (action !== "app_execute") throw new Error("Unsupported app action.");
    const owner = stringArg(args.owner, "", 100), repo = stringArg(args.repo, "", 100);
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) throw new Error("A valid GitHub owner and repository are required.");
    const operation = stringArg(args.operation, "", 80);
    let url = "";
    if (operation === "get_repository") url = "https://api.github.com/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo);
    else if (operation === "list_issues") url = "https://api.github.com/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/issues?state=open&per_page=50";
    else if (operation === "list_workflows") url = "https://api.github.com/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/actions/workflows?per_page=50";
    else throw new Error("Supported GitHub operations: get_repository, list_issues, list_workflows.");
    const response = await fetch(url, {
      headers: { "Authorization": "Bearer " + process.env.GITHUB_TOKEN, "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "eSirVibe" },
      signal: AbortSignal.timeout(15000)
    });
    const result = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) throw new Error("GitHub returned HTTP " + response.status + ": " + stringArg(result.message, "Request failed.", 500));
    return { status: "completed", operation, result };
  }
}

const providers: Record<RuntimeKind, ExecutionProviderAdapter> = {
  terminal: new E2BTerminalProvider(), browser: new BrowserbaseProvider(), app: new AppProvider()
};
export function getNodeCapabilities() {
  return {
    executionGateConfigured: Boolean(process.env.ESIRVIBE_EXECUTION_TOKEN),
    providers: {
      terminal: { configured: Boolean(process.env.E2B_API_KEY), provider: "E2B isolated Linux sandbox" },
      browser: { configured: Boolean(process.env.BROWSERBASE_API_KEY && process.env.BROWSERBASE_PROJECT_ID), provider: "Browserbase remote Chromium" },
      apps: {
        github: { configured: Boolean(process.env.GITHUB_TOKEN), supported: true, operations: ["get_repository", "list_issues", "list_workflows"] },
        gmail: { configured: false, supported: false }, whatsapp: { configured: false, supported: false },
        youtube: { configured: false, supported: false }, drive: { configured: false, supported: false }, canva: { configured: false, supported: false }
      }
    },
    runtime: "server-http",
    futureDesktopBridge: "NodeExecutionProvider interface"
  };
}
export async function handleNodeApi(request: IncomingMessage, response: ServerResponse, pathname: string): Promise<void> {
  if (!authorised(request)) {
    sendJson(response, process.env.ESIRVIBE_EXECUTION_TOKEN ? 401 : 503, {
      code: process.env.ESIRVIBE_EXECUTION_TOKEN ? "unauthorized" : "execution_gate_not_configured",
      error: process.env.ESIRVIBE_EXECUTION_TOKEN
        ? "Execution access is locked. Enter the workspace execution token in Settings."
        : "Execution is disabled until ESIRVIBE_EXECUTION_TOKEN is configured on the server."
    });
    return;
  }
  try {
    if (request.method !== "POST") { sendJson(response, 405, { error: "Method not allowed." }); return; }
    const body = await readJson(request);
    if (pathname === "/api/nodes/create") {
      const provider = providers[stringArg(body.kind) as RuntimeKind];
      if (!provider) throw new Error("Unsupported execution node type.");
      sendJson(response, 200, await provider.create(body));
      return;
    }
    if (pathname === "/api/nodes/action") {
      const provider = providers[stringArg(body.kind) as RuntimeKind];
      if (!provider) throw new Error("Unsupported execution node type.");
      const session = body.session && typeof body.session === "object" && !Array.isArray(body.session) ? body.session as Record<string, unknown> : {};
      const args = body.args && typeof body.args === "object" && !Array.isArray(body.args) ? body.args as Record<string, unknown> : {};
      const action = stringArg(body.action) as RuntimeAction;
      if (stringArg(body.kind) === "terminal" && action === "terminal_run") {
        response.writeHead(200, {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-store, no-transform",
          "X-Accel-Buffering": "no"
        });
        try {
          const result = await provider.execute(session, action, args, (event) => {
            if (!response.writableEnded) response.write(JSON.stringify({ type: "event", event }) + "\n");
          });
          if (!response.writableEnded) response.end(JSON.stringify({ type: "result", result }) + "\n");
        } catch (error) {
          const code = (error as { code?: string })?.code;
          const message = error instanceof Error ? redactSecrets(error.message) : "Terminal command failed.";
          if (!response.writableEnded) response.end(JSON.stringify({ type: "error", code: code || "node_runtime_error", error: message }) + "\n");
        }
        return;
      }
      sendJson(response, 200, await provider.execute(session, action, args));
      return;
    }
    sendJson(response, 404, { error: "Unknown node runtime route." });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    const status = code === "provider_not_configured" ? 503 : code === "integration_unavailable" ? 424 : 400;
    sendJson(response, status, { code: code || "node_runtime_error", error: error instanceof Error ? redactSecrets(error.message) : "Node runtime action failed." });
  }
}
