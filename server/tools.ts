export interface AgentToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

const string = { type: "string" };
const number = { type: "number" };

const tools: AgentToolDefinition[] = [
  {
    name: "board_draw_lesson",
    description: "Create one complete, structured teaching visual on the whiteboard. Use selectively: only when the user explicitly requests a visual or a diagram materially improves understanding of a multi-step process, mathematical solution, comparison, system, timeline or network of ideas. Do not use for greetings, small talk, simple facts or explanations that are clearer in text. Prefer this over many low-level shape calls. Keep headings short, details concise, and show only the relationships that matter.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Clear title for the visual lesson." },
        subtitle: { type: "string", description: "Optional one-line learning objective or framing." },
        layout: { type: "string", enum: ["sequence", "worked_example", "comparison", "concept_map"], description: "Choose the visual structure that best teaches the topic." },
        sections: {
          type: "array",
          minItems: 2,
          maxItems: 8,
          description: "Teaching cards. Each card should express one idea, step, comparison point or example.",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Short unique ID used by connections." },
              heading: { type: "string", description: "Short card heading." },
              detail: { type: "string", description: "Optional concise explanation, formula or example; aim for one or two short sentences." },
              kind: { type: "string", enum: ["concept", "step", "example", "result", "question", "warning"] }
            },
            required: ["heading"],
            additionalProperties: false
          }
        },
        connections: {
          type: "array",
          maxItems: 12,
          description: "Optional directional relationships between section IDs. Omit for default sequence or concept-map connections; comparisons default to unconnected panels.",
          items: {
            type: "object",
            properties: {
              from: { type: "string" },
              to: { type: "string" },
              label: { type: "string" }
            },
            required: ["from", "to"],
            additionalProperties: false
          }
        },
        takeaway: { type: "string", description: "Optional one-sentence key takeaway placed beneath the visual." }
      },
      required: ["title", "layout", "sections"],
      additionalProperties: false
    }
  },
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
    name: "memory_remember",
    description: "Save a short, non-sensitive fact or preference to this browser's local memory. Use ONLY when the user explicitly asks you to remember or save something. Never store passwords, access tokens, financial account details, health information, or other sensitive personal data.",
    parameters: {
      type: "object",
      properties: {
        content: { type: "string", description: "One concise fact or preference, maximum 500 characters." },
        category: { type: "string", description: "Short category such as preference, project, or goal." }
      },
      required: ["content"], additionalProperties: false
    }
  },
  {
    name: "memory_search",
    description: "Search the user's saved local memories when a previous preference, project detail or fact is relevant to the current conversation.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "Keywords describing the memory to find." } },
      required: ["query"], additionalProperties: false
    }
  },
  {
    name: "memory_forget",
    description: "Remove saved local memories matching a user's explicit request to forget a fact. Use memory ID for a specific record. Use query 'all' only when the user explicitly asks to clear all saved memories.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "Exact memory ID, phrase to remove, or 'all' to clear every memory." } },
      required: ["query"], additionalProperties: false
    }
  },
  {
    name: "get_local_time",
    description: "Get the current local date and time in the application's configured timezone.",
    parameters: { type: "object", properties: {}, additionalProperties: false }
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
