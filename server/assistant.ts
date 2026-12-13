import type { IncomingMessage, ServerResponse } from "node:http";
import { validateProcessPlan } from "../src/domain/lifecycle.js";
import type { ProposedProcess } from "../src/domain/types.js";

const maxBodyBytes = 512 * 1024;
const defaultModel = process.env.OPENROUTER_MODEL || "openai/gpt-4o-mini";

type SafeMessage = { role: "user" | "assistant"; content: string };
type AuthenticatedUser = { id: string; email?: string };

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  if (response.headersSent || response.writableEnded) return;
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify(payload));
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += data.length;
    if (size > maxBodyBytes) throw new Error("The assistant request is too large.");
    chunks.push(data);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The assistant request must be a JSON object.");
  }
  return value as Record<string, unknown>;
}

function safeMessages(value: unknown): SafeMessage[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("Conversation messages are required.");
  return value.slice(-28).map((item) => {
    if (!item || typeof item !== "object") throw new Error("A conversation message is invalid.");
    const message = item as Record<string, unknown>;
    if (message.role !== "user" && message.role !== "assistant") throw new Error("Only user and assistant messages are accepted.");
    if (typeof message.content !== "string" || !message.content.trim()) throw new Error("Conversation message content is required.");
    if (message.content.length > 12000) throw new Error("A conversation message is too long.");
    return { role: message.role, content: message.content.trim() };
  });
}

async function authenticate(request: IncomingMessage): Promise<
  { user: AuthenticatedUser; error?: never } | { user?: never; error: { status: number; message: string } }
> {
  const authorization = request.headers.authorization || "";
  const accessToken = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!accessToken) return { error: { status: 401, message: "Sign in to use the eSirVibe assistant." } };

  const baseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY || "";
  if (!baseUrl || !publishableKey) {
    return { error: { status: 503, message: "Workspace authentication is not configured on this deployment." } };
  }

  try {
    const response = await fetch(baseUrl + "/auth/v1/user", {
      headers: {
        apikey: publishableKey,
        Authorization: "Bearer " + accessToken,
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return { error: { status: 401, message: "Your workspace session is invalid or has expired. Sign in again." } };
    const user = await response.json() as { id?: string; email?: string };
    if (!user.id) return { error: { status: 401, message: "The workspace identity could not be verified." } };
    return { user: { id: user.id, email: user.email } };
  } catch {
    return { error: { status: 503, message: "Workspace authentication could not be reached. Try again." } };
  }
}

async function* readSse(response: Response): AsyncGenerator<Record<string, unknown>> {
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
      try { yield JSON.parse(data) as Record<string, unknown>; } catch { /* Ignore provider keepalives. */ }
    }
  }
}

async function handleConversationTurn(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const auth = await authenticate(request);
  if (!auth.user) {
    sendJson(response, auth.error.status, { error: auth.error.message });
    return;
  }
  const apiKey = process.env.OPENROUTER_API_KEY || "";
  if (!apiKey) {
    sendJson(response, 503, { error: "The language model is not configured on this deployment." });
    return;
  }

  let messages: SafeMessage[];
  try {
    const payload = await readJson(request);
    messages = safeMessages(payload.messages);
  } catch (error) {
    sendJson(response, 400, { error: error instanceof Error ? error.message : "Invalid conversation request." });
    return;
  }

  response.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
    "X-Content-Type-Options": "nosniff"
  });

  const controller = new AbortController();
  response.on("close", () => { if (!response.writableEnded) controller.abort(); });

  try {
    const upstream = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.APP_URL || "https://esirvibe.com",
        "X-Title": "eSirVibe Process Computing"
      },
      body: JSON.stringify({
        model: defaultModel,
        stream: true,
        temperature: 0.35,
        max_tokens: 1200,
        messages: [{
          role: "system",
          content: [
            "You are eSirVibe, the conversational intent and requirements engine inside a computing environment.",
            "Your first job is to understand the user's desired outcome, not to execute it.",
            "Ask focused follow-up questions when important objectives, constraints, context, deliverables, permissions or success criteria are unclear.",
            "Use information already supplied in the conversation and do not ask the user to repeat it.",
            "When enough is known, summarise the work that should be specified in a brief and ask whether the user wants you to prepare that brief.",
            "Do not run tools, create browser or terminal sessions, send messages, publish, spend money or perform external actions in this conversation endpoint.",
            "Do not claim to have inspected repositories, files, applications or live data unless the user supplied that information in this conversation.",
            "Distinguish known facts, assumptions and missing context. Keep language direct and easy to understand."
          ].join(" ")
        }, ...messages]
      }),
      signal: controller.signal
    });

    if (!upstream.ok) {
      const detail = (await upstream.text()).slice(0, 900);
      throw new Error("The language model returned " + upstream.status + ": " + detail);
    }

    for await (const frame of readSse(upstream)) {
      const choices = frame.choices as Array<Record<string, unknown>> | undefined;
      const delta = choices?.[0]?.delta as Record<string, unknown> | undefined;
      if (typeof delta?.content === "string" && delta.content) {
        if (!response.writableEnded && !response.destroyed) {
          response.write("data: " + JSON.stringify({ type: "delta", text: delta.content }) + "\n\n");
        }
      }
    }
    if (!response.writableEnded && !response.destroyed) {
      response.write("data: " + JSON.stringify({ type: "done" }) + "\n\n");
      response.end();
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    if (!response.writableEnded && !response.destroyed) {
      response.write("data: " + JSON.stringify({
        type: "error",
        message: error instanceof Error ? error.message : "The assistant turn failed."
      }) + "\n\n");
      response.end();
    }
  }
}

function stringValue(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim().slice(0, 2000) : fallback;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
    .map((item) => item.trim().slice(0, 500));
}

export type NormalisedBriefProposal =
  | { ready: false; clarificationQuestions: string[] }
  | {
      ready: true;
      clarificationQuestions: string[];
      brief: {
        title: string;
        objective: string;
        background: string;
        requirements: string[];
        constraints: string[];
        deliverables: string[];
        proposedProcesses: ProposedProcess[];
        requiredResources: string[];
        successCriteria: string[];
        approvalRequirements: string[];
        executionConfig: Record<string, unknown>;
      };
    };

export function normaliseBriefProposal(value: unknown): NormalisedBriefProposal {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The model did not return a brief object.");
  const record = value as Record<string, unknown>;
  const questions = stringArray(record.clarificationQuestions);

  if (record.ready === false) {
    return { ready: false, clarificationQuestions: questions.length ? questions : ["Please clarify the remaining requirements before creating a brief."] };
  }
  if (record.ready !== true || !record.brief || typeof record.brief !== "object" || Array.isArray(record.brief)) {
    throw new Error("The model's brief response is incomplete.");
  }

  const raw = record.brief as Record<string, unknown>;
  const rawProcesses = Array.isArray(raw.proposedProcesses) ? raw.proposedProcesses : [];
  const proposedProcesses: ProposedProcess[] = rawProcesses.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("A proposed process is invalid.");
    }
    const process = item as Record<string, unknown>;
    return {
      key: stringValue(process.key, "process-" + (index + 1)),
      name: stringValue(process.name),
      description: stringValue(process.description),
      inputs: stringArray(process.inputs),
      expectedOutputs: stringArray(process.expectedOutputs),
      requiredResources: stringArray(process.requiredResources),
      dependsOnKeys: stringArray(process.dependsOnKeys)
    };
  });

  const brief = {
    title: stringValue(raw.title),
    objective: stringValue(raw.objective),
    background: stringValue(raw.background),
    requirements: stringArray(raw.requirements),
    constraints: stringArray(raw.constraints),
    deliverables: stringArray(raw.deliverables),
    proposedProcesses,
    requiredResources: stringArray(raw.requiredResources),
    successCriteria: stringArray(raw.successCriteria),
    approvalRequirements: stringArray(raw.approvalRequirements),
    executionConfig: raw.executionConfig && typeof raw.executionConfig === "object" && !Array.isArray(raw.executionConfig)
      ? raw.executionConfig as Record<string, unknown> : {}
  };

  if (!brief.title || !brief.objective) throw new Error("The brief needs a title and objective.");
  if (!brief.proposedProcesses.length) throw new Error("The brief must propose at least one process before it can be approved.");
  const errors = validateProcessPlan(brief.proposedProcesses);
  if (errors.length) throw new Error("The proposed process plan is invalid: " + errors.join(" "));
  brief.requiredResources = [...new Set([
    ...brief.requiredResources,
    ...brief.proposedProcesses.flatMap((process) => process.requiredResources)
  ])];
  if (!brief.approvalRequirements.length) brief.approvalRequirements = ["User approval before execution."];
  return { ready: true, clarificationQuestions: [], brief };
}

async function handleBriefProposal(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const auth = await authenticate(request);
  if (!auth.user) {
    sendJson(response, auth.error.status, { error: auth.error.message });
    return;
  }
  const apiKey = process.env.OPENROUTER_API_KEY || "";
  if (!apiKey) {
    sendJson(response, 503, { error: "The language model is not configured on this deployment." });
    return;
  }

  let messages: SafeMessage[];
  try {
    const payload = await readJson(request);
    messages = safeMessages(payload.messages);
  } catch (error) {
    sendJson(response, 400, { error: error instanceof Error ? error.message : "Invalid brief request." });
    return;
  }

  try {
    const upstream = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.APP_URL || "https://esirvibe.com",
        "X-Title": "eSirVibe Brief Engine"
      },
      body: JSON.stringify({
        model: defaultModel,
        stream: false,
        temperature: 0.15,
        max_tokens: 5000,
        response_format: { type: "json_object" },
        messages: [{
          role: "system",
          content: [
            "Convert the conversation into an executable work brief. Do not execute anything.",
            "Return one valid JSON object and no markdown with this shape:",
            '{"ready":boolean,"clarificationQuestions":string[],"brief":null|{"title":string,"objective":string,"background":string,"requirements":string[],"constraints":string[],"deliverables":string[],"proposedProcesses":[{"key":string,"name":string,"description":string,"inputs":string[],"expectedOutputs":string[],"requiredResources":string[],"dependsOnKeys":string[]}],"requiredResources":string[],"successCriteria":string[],"approvalRequirements":string[],"executionConfig":object}}',
            "When essential information is missing, set ready=false, provide targeted clarificationQuestions, and set brief=null.",
            "When ready=true, include a dynamic process breakdown that is sufficient to produce the requested deliverables. Do not force a fixed number of processes.",
            "Dependencies must refer to process keys in the same plan and must not contain cycles.",
            "Use resource capabilities from this vocabulary only where relevant: model, browser, terminal, github. Do not pretend Gmail, WhatsApp, YouTube, Google Drive or Canva are configured.",
            "Separate facts given by the user from assumptions. State important assumptions in background or constraints.",
            "Include measurable success criteria and approvalRequirements. Include no external side effect such as publishing, payment or sending messages unless explicitly requested.",
            "Do not invent sources, project inspections, live results or connected account access."
          ].join(" ")
        }, ...messages]
      }),
      signal: AbortSignal.timeout(45000)
    });

    if (!upstream.ok) {
      const detail = (await upstream.text()).slice(0, 900);
      throw new Error("The brief model returned " + upstream.status + ": " + detail);
    }
    const payload = await upstream.json() as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error("The model returned an empty brief.");
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new Error("The model returned invalid JSON. Try generating the brief again.");
    }
    sendJson(response, 200, normaliseBriefProposal(parsed));
  } catch (error) {
    sendJson(response, 502, { error: error instanceof Error ? error.message : "The brief could not be generated." });
  }
}

export async function handleAssistantApi(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string
): Promise<void> {
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Method not allowed." });
    return;
  }
  if (pathname === "/api/assistant/turn") {
    await handleConversationTurn(request, response);
    return;
  }
  if (pathname === "/api/assistant/propose-brief") {
    await handleBriefProposal(request, response);
    return;
  }
  sendJson(response, 404, { error: "Unknown assistant endpoint." });
}
