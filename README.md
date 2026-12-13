# eSirVibe Workspace

eSirVibe is an AI-native infinite workspace built around one shared Excalidraw board and a semantic graph of conversations, projects and learning threads.

## Current workspace

- One continuous infinite canvas shared by every node.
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

Requirements: Node.js 20.11 or newer.

```bash
cp .env.example .env
# Add OPENROUTER_API_KEY and OPENROUTER_MODEL to .env
npm install
npm run dev
```

Open http://localhost:5173. For production-style local serving, run `npm run build && npm start`.

## Semantic node model

The board is a single shared scene. A node owns its conversation history and metadata (kind, title, position, visibility, group and connections), not a separate drawing surface. Hide removes a node card from view; delete removes the semantic thread and its links while leaving drawn board content intact. Existing local workspaces are migrated by combining their canvas elements onto one board and retaining their chat histories as nodes.

Future iterations can add typed relationships, nested/group summaries, references between nodes in model context, and agent-authored node creation.

## Agent tools

The server publishes OpenAI-compatible tools to OpenRouter. The browser executes approved canvas operations against the active Excalidraw API. Current tools include text, shape, arrow and flowchart creation; editing/deleting selected elements; clear, zoom-to-fit, board summary and local time.

## Deployment and voice

Set `OPENROUTER_API_KEY` as a server-side Vercel environment variable. Add authentication, per-user rate limits, quotas and durable storage before opening the service to untrusted users.

Voice mode is selected by default. Sir Vibes is a flame-head SVG character, not a static image: three separate flame tongues flow independently while its eyes blink and look around and its mouth changes with listening, thinking and speaking states. The character has no body or limbs. It follows the active semantic node, looks toward the user's pointer and can be dragged around the canvas. Tap its Talk control to start or stop a voice conversation; the microphone is opt-in. Speech recognition uses browser speech recognition; speech output loads Kokoro on demand with browser speech-synthesis fallback.
