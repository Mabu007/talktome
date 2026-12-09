export interface AgentTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (input: Record<string, unknown>) => Promise<unknown>;
}

const tools = new Map<string, AgentTool>();

tools.set("get_local_time", {
  name: "get_local_time",
  description: "Get the current local date and time for the configured application timezone.",
  parameters: {
    type: "object",
    properties: {},
    additionalProperties: false
  },
  execute: async () => {
    const timeZone = process.env.APP_TIME_ZONE || "Africa/Johannesburg";
    const now = new Date();
    return {
      timeZone,
      iso: now.toISOString(),
      local: new Intl.DateTimeFormat("en-ZA", {
        timeZone,
        dateStyle: "full",
        timeStyle: "long"
      }).format(now)
    };
  }
});

export function getToolDefinitions() {
  return Array.from(tools.values()).map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters
    }
  }));
}

export async function executeAllowedTool(name: string, rawArguments: string): Promise<string> {
  const tool = tools.get(name);
  if (!tool) return JSON.stringify({ error: "Tool is not permitted." });

  let args: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(rawArguments || "{}") as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      args = parsed as Record<string, unknown>;
    }
  } catch {
    return JSON.stringify({ error: "Tool arguments were not valid JSON." });
  }

  try {
    return JSON.stringify(await tool.execute(args));
  } catch {
    return JSON.stringify({ error: "The tool failed." });
  }
}
