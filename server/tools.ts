export interface AgentToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

const string = { type: "string" };
const number = { type: "number" };

const tools: AgentToolDefinition[] = [
  {
    name: "board_create_text",
    description: "Write a text label or explanation onto the whiteboard. Use this for headings, definitions, notes and labels. Coordinates are canvas pixels.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "Text to place on the board." },
        x: { type: "number", description: "Horizontal canvas coordinate." },
        y: { type: "number", description: "Vertical canvas coordinate." },
        fontSize: { type: "number", description: "Font size in pixels. Default 24." },
        color: { type: "string", description: "Optional text color in hex." }
      },
      required: ["text", "x", "y"],
      additionalProperties: false
    }
  },
  {
    name: "board_create_shape",
    description: "Create a rectangle, ellipse, diamond, or sticky note on the whiteboard. Add a label when the shape should contain text.",
    parameters: {
      type: "object",
      properties: {
        shape: { type: "string", enum: ["rectangle", "ellipse", "diamond", "sticky_note"] },
        x: number,
        y: number,
        width: number,
        height: number,
        label: string,
        strokeColor: string,
        backgroundColor: string
      },
      required: ["shape", "x", "y"],
      additionalProperties: false
    }
  },
  {
    name: "board_create_arrow",
    description: "Draw an arrow between two points. Use it to show sequence, cause, direction or relationships.",
    parameters: {
      type: "object",
      properties: {
        x: number,
        y: number,
        width: number,
        height: number,
        label: string,
        strokeColor: string
      },
      required: ["x", "y", "width", "height"],
      additionalProperties: false
    }
  },
  {
    name: "board_create_flowchart",
    description: "Create a connected flowchart or concept map. Supply positioned nodes and edges that connect node IDs. Prefer readable spacing and short labels.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        nodes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: string,
              label: string,
              shape: { type: "string", enum: ["rectangle", "ellipse", "diamond", "sticky_note"] },
              x: number,
              y: number,
              width: number,
              height: number,
              backgroundColor: string,
              strokeColor: string
            },
            required: ["id", "label", "x", "y"],
            additionalProperties: false
          }
        },
        edges: {
          type: "array",
          items: {
            type: "object",
            properties: {
              from: string,
              to: string,
              label: string
            },
            required: ["from", "to"],
            additionalProperties: false
          }
        }
      },
      required: ["nodes", "edges"],
      additionalProperties: false
    }
  },
  {
    name: "board_update_selected",
    description: "Move the currently selected objects together using deltaX/deltaY, or restyle them. Only supplied properties are changed.",
    parameters: {
      type: "object",
      properties: {
        deltaX: number,
        deltaY: number,
        strokeColor: string,
        backgroundColor: string,
        opacity: number
      },
      additionalProperties: false
    }
  },
  {
    name: "board_delete_selected",
    description: "Delete the currently selected whiteboard elements.",
    parameters: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "board_clear",
    description: "Clear every element from the current whiteboard. Only use when the user clearly asks to clear or start over.",
    parameters: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "board_zoom_to_fit",
    description: "Zoom and pan the whiteboard so its existing content fits into view.",
    parameters: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "board_get_summary",
    description: "Inspect the current whiteboard and return a compact summary of the existing objects. Use before editing or extending existing content.",
    parameters: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "get_local_time",
    description: "Get the current local date and time in the application's configured timezone.",
    parameters: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "workspace_create_node",
    description: "Create a real Terminal, Browser or App execution node. For App nodes choose github, gmail, whatsapp, youtube, drive or canva; unavailable connectors are explicitly reported as unavailable.",
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["terminal", "browser", "app"] },
        name: { type: "string" }, appId: { type: "string", enum: ["github", "gmail", "whatsapp", "youtube", "drive", "canva"] },
        x: number, y: number
      },
      required: ["kind"], additionalProperties: false
    }
  },
  {
    name: "workspace_connect_nodes",
    description: "Create a directed dependency or data-flow edge between two existing workspace nodes.",
    parameters: {
      type: "object",
      properties: { sourceNodeId: string, destinationNodeId: string, type: { type: "string", enum: ["dependency", "data", "reference"] } },
      required: ["sourceNodeId", "destinationNodeId"], additionalProperties: false
    }
  },
  {
    name: "workspace_pass_output",
    description: "Pass the output of one execution node into another node's input data as an auditable data-flow handoff.",
    parameters: {
      type: "object",
      properties: { sourceNodeId: string, destinationNodeId: string, key: string },
      required: ["sourceNodeId", "destinationNodeId"], additionalProperties: false
    }
  },
  {
    name: "terminal_run",
    description: "Run a shell command in an existing isolated E2B Terminal node, never on the Vercel host. Destructive and privileged commands require user approval in the terminal inspector.",
    parameters: {
      type: "object",
      properties: { nodeId: string, command: string, cwd: string, timeoutMs: number },
      required: ["nodeId", "command"], additionalProperties: false
    }
  },
  {
    name: "terminal_read",
    description: "Read the latest bytes from an existing interactive terminal node.",
    parameters: { type: "object", properties: { nodeId: string }, required: ["nodeId"], additionalProperties: false }
  },
  {
    name: "terminal_input",
    description: "Send text or keystrokes into an existing interactive terminal PTY.",
    parameters: { type: "object", properties: { nodeId: string, input: string }, required: ["nodeId", "input"], additionalProperties: false }
  },
  {
    name: "workspace_inspect_node",
    description: "Inspect an existing node's type, status, provider, latest output, error and recent activity logs. Do not expose session credentials.",
    parameters: { type: "object", properties: { nodeId: string }, required: ["nodeId"], additionalProperties: false }
  },
  {
    name: "browser_navigate",
    description: "Navigate an existing Browserbase browser node to a public http/https URL. Private and local network destinations are blocked.",
    parameters: { type: "object", properties: { nodeId: string, url: string }, required: ["nodeId", "url"], additionalProperties: false }
  },
  {
    name: "browser_inspect",
    description: "Inspect the current page title, URL, visible text and open tabs in an existing browser node.",
    parameters: { type: "object", properties: { nodeId: string }, required: ["nodeId"], additionalProperties: false }
  },
  {
    name: "browser_scroll",
    description: "Scroll the current page in an existing browser node.",
    parameters: { type: "object", properties: { nodeId: string, amount: number }, required: ["nodeId"], additionalProperties: false }
  },
  {
    name: "browser_screenshot",
    description: "Capture a screenshot of the current page in an existing browser node. The screenshot is saved on the node for the user to inspect.",
    parameters: { type: "object", properties: { nodeId: string }, required: ["nodeId"], additionalProperties: false }
  },
  {
    name: "browser_click",
    description: "Click an element in an existing browser node using a CSS selector.",
    parameters: { type: "object", properties: { nodeId: string, selector: string }, required: ["nodeId", "selector"], additionalProperties: false }
  },
  {
    name: "browser_fill",
    description: "Fill a form field in an existing browser node using a CSS selector.",
    parameters: { type: "object", properties: { nodeId: string, selector: string, value: string }, required: ["nodeId", "selector", "value"], additionalProperties: false }
  },
  {
    name: "app_execute",
    description: "Use an authorized App node. Only GitHub read-only repository inspection, issue listing and workflow listing are currently implemented.",
    parameters: {
      type: "object",
      properties: { nodeId: string, operation: { type: "string", enum: ["get_repository", "list_issues", "list_workflows"] }, owner: string, repo: string },
      required: ["nodeId", "operation", "owner", "repo"], additionalProperties: false
    }
  }
];

export function getToolDefinitions() {
  return tools.map((tool) => ({
    type: "function" as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters
    }
  }));
}
