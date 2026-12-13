# eSirVibe Workspace

eSirVibe is an AI-native infinite workspace built around one shared Excalidraw board and a semantic graph of conversations, projects and learning threads.

## Current workspace

- One continuous infinite canvas shared by every node.
- Execution nodes: Terminal (E2B isolated Linux), Browser (Browserbase remote Chromium) and App (an explicit integration registry).
- Semantic nodes represent chats, projects and learning threads; each keeps its own conversation and model context.
- Nodes can be hidden, restored, deleted, connected and grouped without creating separate boards or chat sessions.
- Connected nodes show graph edges on the canvas; selecting a node switches the active assistant context.
- Each assistant request receives a bounded graph snapshot with node titles, kinds, groups, links and recent excerpts, so the agent can reason across related threads while maintaining the selected node's conversation history.
- Existing local workspaces are migrated into nodes on the shared board the first time the updated app opens.
- Drawing tools live in the application header and use Excalidraw's imperative API.
- Workspace backgrounds: grid, dots or blank white.
- Chat and Voice interaction modes, with Voice selected by default.
- Sir Vibes: a flame-head SVG companion with three independently animated fire tongues, blinking expressive eyes, a voice-reactive mouth, pointer gaze, active-node awareness and drag-to-move positioning. The character has no body or limbs.
- Tap the avatar's Talk control to use the existing microphone, assistant and speech-output pipeline from either Chat or Voice mode.
- Profile popover contains OpenRouter settings and node management.
- OpenRouter key remains server-side; the browser stores node and board state locally.
- Existing TalkToMe browser storage keys are intentionally retained so previously saved workspaces survive the rebrand.
- React + TypeScript + Vite + Node.

## Run locally

Requirements: Node.js 22.19 or newer.

```bash
cp .env.example .env
# Add OPENROUTER_API_KEY and OPENROUTER_MODEL to .env
npm install
npm run dev
```

Open http://localhost:5173. For production-style local serving, run `npm run build && npm start`.

## Semantic node model

The board is a single shared scene. Chat, project and learning nodes retain conversation history; Terminal, Browser and App nodes additionally carry execution state, provider/session references, input/output data, permissions, activity logs and error details. Directed workspace edges model dependencies, data flow and references. The graph is saved with the existing local workspace key; remote provider sessions are referenced by ID and may expire independently of local metadata. Hide removes a node card from view; delete removes the node and graph edges while leaving drawn board content intact.

Future iterations can add typed relationships, nested/group summaries, references between nodes in model context, and agent-authored node creation.

## Agent tools

The server publishes OpenAI-compatible tools to OpenRouter. The browser executes approved canvas operations against the active Excalidraw API. Current tools include text, shape, arrow and flowchart creation; editing/deleting selected elements; clear, zoom-to-fit, board summary and local time.

## Deployment and voice

Set `OPENROUTER_API_KEY` as a server-side Vercel environment variable. Add authentication, per-user rate limits, quotas and durable storage before opening the service to untrusted users.

Voice mode is selected by default. Sir Vibes is a flame-head SVG character, not a static image: three separate flame tongues flow independently while its eyes blink and look around and its mouth changes with listening, thinking and speaking states. The character has no body or limbs. It follows the active semantic node, looks toward the user's pointer and can be dragged around the canvas. Tap its Talk control to start or stop a voice conversation; the microphone is opt-in. Speech recognition uses browser speech recognition; speech output loads Kokoro on demand with browser speech-synthesis fallback.


## Execution nodes

The node system has serialisable records, execution state, provider session references and directed graph edges. A provider-neutral runtime client talks to the current Node server; a future Tauri 2 adapter can replace the HTTP transport without changing node records, graph operations or the provider contracts. Tauri itself is intentionally not installed in this web build.

Terminal nodes create real E2B PTYs and support input, resize, output polling, bounded shell commands, pause and close. Browser nodes create observable Browserbase Chromium sessions; users can inspect the hosted live debugger while the agent navigates, clicks, fills, scrolls, inspects and screenshots. App nodes are connector-backed: GitHub currently offers read-only repository, issue and workflow inspection when GITHUB_TOKEN is set. Unsupported app connectors are never reported as connected.

Execution references and the graph are stored in this browser's workspace data. Remote session state belongs to the provider and can expire; after expiry the node must be reconnected or recreated. Vercel Functions do not host long-running terminal or browser processes themselves; provider environments do. The execution access token is a shared deployment gate for this single-user prototype, not multi-tenant authentication.
