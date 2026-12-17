# eSirVibe — Visual Learning Workspace

eSirVibe opens directly into an infinite whiteboard with Sir Vibe, the animated flame-head companion. The board is the product surface: draw, explain, brainstorm, organise ideas and build learning maps without setting up any accounts or API keys first.

## What works immediately

- **Infinite whiteboard:** Excalidraw with drawing tools, grid/dots/blank backgrounds and one continuous canvas.
- **Sir Vibe:** animated flame-head character with expressive eyes, mouth movement, gaze tracking, drag positioning and Talk control.
- **Local demo agent:** works without API credentials. It can create example flowcharts for machine learning, voice assistants, maths, photosynthesis and project planning so the whiteboard can be explored immediately.
- **Workspace nodes:** chat, project and learning nodes share the same board while keeping their own conversations and context.
- **Local autosave:** board, nodes, conversations and preferences are saved in this browser using the existing TalkToMe storage keys.
- **MediaPipe presence detection:** the Presence button loads MediaPipe Tasks Vision face detection only after the user enables the camera. No camera starts automatically.
- **MediaPipe speech output:** Kokoro TTS uses MediaPipe Tasks Audio and loads on demand when Sir Vibe speaks. It downloads a large local model on first use; browser speech synthesis is the fallback if Kokoro cannot load.
- **Browser speech input:** voice recognition is opt-in and uses the browser's speech recognition support when available.

## AI provider is optional

The workspace, whiteboard and local demo agent do **not** require an OpenRouter key. The optional live model provider adds open-ended chat, reasoning and AI-generated board tool calls.

To enable it later, set these server-side variables:

    OPENROUTER_API_KEY=
    OPENROUTER_MODEL=openai/gpt-4o-mini

Never prefix the key with `VITE_` or expose it in browser code. Without the key, the app stays in local demo mode instead of showing a setup blocker.

Hosted speech-to-text is also optional. Browser speech recognition works without STT API credentials.

## Run locally

Requirements: Node.js 20.11 or newer.

    npm install
    npm run dev

Open http://localhost:5173. You do not need to create a `.env` file to open the whiteboard.

For production-style local serving:

    npm run build
    npm start

## MediaPipe components

- `@mediapipe/tasks-vision` loads the BlazeFace short-range face detector when Presence is enabled. Detection runs twice per second in the browser. Camera access is opt-in and no video is uploaded or stored by this feature.
- `@mediapipe/tasks-audio` powers local Kokoro text-to-speech. The model is not downloaded on app startup; it loads only when a voice reply is requested. The initial download is approximately 295 MB. If the model or browser delegate is unavailable, Kokoro falls back to the operating-system/browser voice.

The MediaPipe model files are downloaded from their published model hosting locations when those optional features are first used.

## Firebase and persistence

The immediate preview uses browser-local persistence so the application can be opened and demonstrated without authentication configuration. Supabase is not used. Firebase Authentication and Firestore can be enabled as the account and cloud-sync layer later without making the whiteboard dependent on Firebase configuration.

## Optional OpenRouter deployment configuration

Set `OPENROUTER_API_KEY` in Vercel's server environment when you are ready for the live AI provider. The preview does not need this value to display and use the whiteboard's local demo mode.

## Existing workspace compatibility

The existing TalkToMe storage keys are intentionally retained:

- `talktome.workspace.sessions.v1`
- `talktome.workspace.graph.v1`
- `talktome.workspace.model.v1`
- `talktome.workspace.background.v1`

Previously saved local workspaces are loaded and migrated into the shared canvas where possible.
