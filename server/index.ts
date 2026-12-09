import "dotenv/config";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { getToolDefinitions, executeAllowedTool } from "./tools";

const port = Number(process.env.PORT || 8787);
const distDirectory = resolve(process.cwd(), "dist");
const maxJsonBytes = 1024 * 1024;
const maxAudioBytes = 22 * 1024 * 1024;

type Message = { role: "user" | "assistant"; content: string };
type ToolCall = { id: string; name: string; arguments: string };

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  if (response.headersSent || response.writableEnded) return;
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify(payload));
}

async function readBody(request: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) throw new Error("Request body is too large.");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function safeMessages(value: unknown): Message[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("messages must be a non-empty array.");
  return value.slice(-30).map((item) => {
    if (!item || typeof item !== "object") throw new Error("Invalid message.");
    const message = item as Record<string, unknown>;
    if (message.role !== "user" && message.role !== "assistant") throw new Error("Invalid message role.");
    if (typeof message.content !== "string") throw new Error("Message content must be text.");
    if (message.content.length > 8000) throw new Error("A message is too long.");
    return { role: message.role, content: message.content };
  });
}

function emitSse(response: ServerResponse, payload: unknown): void {
  if (response.writableEnded || response.destroyed) return;
  response.write("data: " + JSON.stringify(payload) + "\n\n");
}

async function* readUpstreamEvents(response: Response): AsyncGenerator<Record<string, unknown>> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try {
        yield JSON.parse(data) as Record<string, unknown>;
      } catch {
        // Ignore non-JSON keepalive frames from compatible providers.
      }
    }
  }

  if (buffer.startsWith("data:")) {
    const data = buffer.slice(5).trim();
    if (data && data !== "[DONE]") {
      try {
        yield JSON.parse(data) as Record<string, unknown>;
      } catch {
        // The final frame may be a provider-specific trailer.
      }
    }
  }
}

async function callLanguageModel(
  messages: Array<Record<string, unknown>>,
  signal: AbortSignal,
  response: ServerResponse
): Promise<ToolCall[]> {
  const baseUrl = (process.env.LLM_BASE_URL || "").replace(/\/+$/, "");
  const apiKey = process.env.LLM_API_KEY || "";
  const model = process.env.LLM_MODEL || "";
  if (!baseUrl || !apiKey || !model) {
    throw new Error("Configure LLM_BASE_URL, LLM_API_KEY and LLM_MODEL in .env.");
  }

  const endpoint = baseUrl.endsWith("/chat/completions")
    ? baseUrl
    : baseUrl + "/chat/completions";
  const systemPrompt = process.env.AGENT_SYSTEM_PROMPT ||
    "You are TalkToMe, a warm, emotionally intelligent voice companion. Speak like a thoughtful person, not a help-desk script. Keep spoken answers concise and natural. Ask one useful follow-up at a time. Avoid markdown tables, bullet lists, stage directions and long monologues unless asked. Be honest about uncertainty. You may use get_local_time when current local time matters. Never claim to have executed actions you did not execute.";

  const upstream = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Authorization": "Bearer " + apiKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model,
      stream: true,
      temperature: 0.65,
      max_tokens: 420,
      messages: [{ role: "system", content: systemPrompt }, ...messages],
      tools: getToolDefinitions(),
      tool_choice: "auto",
      parallel_tool_calls: false
    }),
    signal
  });

  if (!upstream.ok) {
    const detail = (await upstream.text()).slice(0, 1200);
    throw new Error("LLM provider returned " + upstream.status + ": " + detail);
  }

  const toolCalls = new Map<number, ToolCall>();
  for await (const frame of readUpstreamEvents(upstream)) {
    const choices = frame.choices as Array<Record<string, unknown>> | undefined;
    const delta = choices?.[0]?.delta as Record<string, unknown> | undefined;
    if (!delta) continue;

    if (typeof delta.content === "string" && delta.content) {
      emitSse(response, { type: "delta", text: delta.content });
    }

    const calls = delta.tool_calls as Array<Record<string, unknown>> | undefined;
    if (calls) {
      for (const call of calls) {
        const index = Number(call.index || 0);
        const existing = toolCalls.get(index) || { id: "", name: "", arguments: "" };
        if (typeof call.id === "string") existing.id = call.id;
        const fn = call.function as Record<string, unknown> | undefined;
        if (typeof fn?.name === "string") existing.name += fn.name;
        if (typeof fn?.arguments === "string") existing.arguments += fn.arguments;
        toolCalls.set(index, existing);
      }
    }
  }
  return Array.from(toolCalls.values()).filter((call) => call.name.length > 0);
}

async function handleChat(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (!process.env.LLM_BASE_URL || !process.env.LLM_API_KEY || !process.env.LLM_MODEL) {
    sendJson(response, 503, {
      error: "The language model is not configured. Add LLM_BASE_URL, LLM_API_KEY and LLM_MODEL to .env."
    });
    return;
  }

  let payload: { messages?: unknown };
  try {
    payload = JSON.parse((await readBody(request, maxJsonBytes)).toString("utf8")) as { messages?: unknown };
  } catch (error) {
    sendJson(response, 400, { error: error instanceof Error ? error.message : "Invalid request body." });
    return;
  }

  let messages: Message[];
  try {
    messages = safeMessages(payload.messages);
  } catch (error) {
    sendJson(response, 400, { error: error instanceof Error ? error.message : "Invalid messages." });
    return;
  }

  response.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no"
  });

  const controller = new AbortController();
  response.on("close", () => {
    if (!response.writableEnded) controller.abort();
  });

  try {
    let conversation: Array<Record<string, unknown>> = messages.map((message) => ({
      role: message.role,
      content: message.content
    }));

    for (let round = 0; round < 3; round += 1) {
      const calls = await callLanguageModel(conversation, controller.signal, response);
      if (controller.signal.aborted) return;
      if (!calls.length) break;

      conversation.push({
        role: "assistant",
        content: null,
        tool_calls: calls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.arguments }
        }))
      });

      for (const call of calls) {
        emitSse(response, { type: "tool", name: call.name });
        const result = await executeAllowedTool(call.name, call.arguments);
        conversation.push({ role: "tool", tool_call_id: call.id, content: result });
      }
    }

    if (!controller.signal.aborted) {
      emitSse(response, { type: "done" });
      response.end();
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    emitSse(response, {
      type: "error",
      message: error instanceof Error ? error.message : "The assistant request failed."
    });
    response.end();
  }
}

async function handleTranscription(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const endpoint = process.env.STT_BASE_URL || "";
  const apiKey = process.env.STT_API_KEY || "";
  const model = process.env.STT_MODEL || "";
  if (!endpoint || !apiKey || !model) {
    sendJson(response, 503, { error: "Hosted speech recognition is not configured." });
    return;
  }

  try {
    const audio = await readBody(request, maxAudioBytes);
    if (!audio.length) {
      sendJson(response, 400, { error: "No audio was received." });
      return;
    }
    const contentType = String(request.headers["content-type"] || "audio/webm").split(";")[0];
    const form = new FormData();
    form.set("model", model);
    form.set("file", new Blob([new Uint8Array(audio)], { type: contentType }), "voice-input.webm");

    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: { "Authorization": "Bearer " + apiKey },
      body: form
    });
    if (!upstream.ok) {
      const detail = (await upstream.text()).slice(0, 1000);
      sendJson(response, 502, { error: "STT provider returned " + upstream.status + ": " + detail });
      return;
    }
    const result = await upstream.json() as { text?: string };
    sendJson(response, 200, { text: typeof result.text === "string" ? result.text : "" });
  } catch (error) {
    sendJson(response, 500, { error: error instanceof Error ? error.message : "Transcription failed." });
  }
}

const mimeTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

async function serveStatic(pathname: string, response: ServerResponse): Promise<void> {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    sendJson(response, 400, { error: "Invalid path." });
    return;
  }

  const requestPath = decoded === "/" ? "/index.html" : decoded;
  const target = resolve(distDirectory, "." + requestPath);
  if (target !== distDirectory && !target.startsWith(distDirectory + sep)) {
    sendJson(response, 403, { error: "Forbidden" });
    return;
  }

  try {
    const fileInfo = await stat(target);
    if (!fileInfo.isFile()) throw new Error("Not a file");
    const contents = await readFile(target);
    response.writeHead(200, {
      "Content-Type": mimeTypes[extname(target)] || "application/octet-stream",
      "Cache-Control": extname(target) === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff"
    });
    response.end(contents);
  } catch {
    if (!extname(decoded)) {
      try {
        const contents = await readFile(join(distDirectory, "index.html"));
        response.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache"
        });
        response.end(contents);
      } catch {
        sendJson(response, 404, { error: "Build the frontend first with npm run build." });
      }
      return;
    }
    sendJson(response, 404, { error: "Not found" });
  }
}

export function handleRequest(request: IncomingMessage, response: ServerResponse): void {
  const url = new URL(request.url || "/", "http://localhost");
  if (request.method === "GET" && url.pathname === "/api/health") {
    const memory = process.memoryUsage();
    sendJson(response, 200, {
      ok: true,
      uptimeSeconds: Math.round(process.uptime()),
      rssMb: Math.round(memory.rss / 1024 / 1024),
      heapUsedMb: Math.round(memory.heapUsed / 1024 / 1024)
    });
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/config") {
    sendJson(response, 200, {
      llmConfigured: Boolean(process.env.LLM_BASE_URL && process.env.LLM_API_KEY && process.env.LLM_MODEL),
      model: process.env.LLM_MODEL || "not configured",
      sttConfigured: Boolean(process.env.STT_BASE_URL && process.env.STT_API_KEY && process.env.STT_MODEL)
    });
    return;
  }
  if (request.method === "POST" && url.pathname === "/api/chat") {
    void handleChat(request, response);
    return;
  }
  if (request.method === "POST" && url.pathname === "/api/transcribe") {
    void handleTranscription(request, response);
    return;
  }
  if (request.method === "GET") {
    void serveStatic(url.pathname, response);
    return;
  }
  sendJson(response, 405, { error: "Method not allowed" });
});

}

if (!process.env.VERCEL) {
  const host = process.env.HOST || "127.0.0.1";
  createServer(handleRequest).listen(port, host, () => {
    process.stdout.write("TalkToMe backend listening on http://" + host + ":" + port + "\\n");
  });
}
