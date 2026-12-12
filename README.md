# TalkToMe Workspace

TalkToMe is an AI-native workspace built around a full-screen Excalidraw whiteboard. The assistant can create and modify canvas content through structured OpenRouter tool calls. The interaction surface is designed to grow into a voice-, gesture-, browser- and app-controlled workspace.

## Current workspace

- Full-screen Excalidraw canvas with a custom horizontal drawing toolbar.
- Native Excalidraw menu, library, export and save controls hidden from the workspace.
- Workspace background selector: grid, dots or clean white.
- Chat and Voice interaction modes, with Voice selected by default.
- Chat opens the conversation and text composer; Voice presents a microphone control and uses the retained browser speech-recognition/Kokoro voice modules.
- Profile popover containing OpenRouter settings and local workspace sessions.
- OpenRouter model catalogue filtered to models that advertise tool-calling support.
- Model selection persisted per browser; the OpenRouter key remains on the server.
- Agent tools for text, shapes, sticky notes, arrows, flowcharts, selection edits, deletion, clearing, board summaries and zoom-to-fit.
- Local sessions with independent canvas scenes and conversation histories.
- Autosaved canvas and session state in the browser.
- React + TypeScript + Vite + Node.

## Run locally

Requirements: Node.js 20.11 or newer.

1. Copy the environment example:

   ```bash
   cp .env.example .env
   ```

2. Add an OpenRouter key to `.env`:

   ```env
   OPENROUTER_API_KEY=your_key
   OPENROUTER_MODEL=openai/gpt-4o-mini
   ```

3. Install and start:

   ```bash
   npm install
   npm run dev
   ```

4. Open http://localhost:5173.

For production-style local serving:

```bash
npm run build
npm start
```

The Node server serves the built application at http://localhost:8787.

## OpenRouter model selection

OpenRouter supplies the model catalogue at `/api/models`. It is filtered to models that advertise support for tool calling and tool-choice support. Select a model from Profile → Settings. The selection is stored in the browser; the provider key remains in the server environment.

Set `OPENROUTER_API_KEY` in the local `.env` file or your deployment's server-side environment variables. Do not expose it through a `VITE_` variable or commit it to Git.

## Agent canvas tools

The server publishes OpenAI-compatible tool definitions to OpenRouter. The browser executes approved canvas tools against the active Excalidraw API and returns the result to the model. The LLM cannot execute arbitrary JavaScript or call arbitrary browser APIs.

Current tool names:

- `board_create_text`
- `board_create_shape`
- `board_create_arrow`
- `board_create_flowchart`
- `board_update_selected`
- `board_delete_selected`
- `board_clear`
- `board_zoom_to_fit`
- `board_get_summary`
- `get_local_time`

Add future browser, gesture and connected-app tools through the same function-calling boundary. Keep each tool's schema, permission checks and client/server execution location explicit.

## Deployment

The Vercel project must have `OPENROUTER_API_KEY` configured as a server-side environment variable for Preview and Production environments. The existing Vercel API catch-all forwards requests to the Node request handler.

For a public deployment, add user authentication, per-user rate limiting, quotas and durable session storage before allowing untrusted visitors to spend the server's OpenRouter balance.

## Voice mode

Voice mode is selected by default. The microphone starts only after the user presses the mic control. Speech recognition uses the browser speech-recognition implementation, and speech output loads the retained Kokoro module on demand with a browser speech-synthesis fallback. These browser features vary by device and browser.

## Commands

- `npm run dev` — start Vite and the Node API.
- `npm run check` — run TypeScript validation.
- `npm test` — run existing unit tests.
- `npm run build` — type-check and build the frontend.
- `npm start` — serve `dist` from the Node backend.
