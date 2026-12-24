# eSirVibe — Visual Learning Workspace

eSirVibe opens directly into one infinite whiteboard with Sir Vibe, an animated flame-head learning companion. Talk or chat with the companion, explore an idea, and use the canvas to make the explanation visible. No account, API key or provider configuration is required to open the app.

## What works immediately

- **One continuous whiteboard:** Excalidraw drawing tools, grid/dot/blank backgrounds and a single shared canvas.
- **Sir Vibe:** three animated flame locks, centered eyes that track the pointer in every direction, mouth movement, drag positioning and a Talk control.
- **Floating Chat:** Chat mode opens a movable conversation card over the canvas. Its conversation is saved with the active drawing.
- **Saved drawings:** create a fresh canvas, give it a title and Save it to the Drawings library. Open a saved drawing later, continue editing it (changes are autosaved), or delete it from the library.
- **Local demo agent:** works without API credentials. It can sketch general concept maps and common visual examples, and it can show working for simple one-variable linear equations.
- **Local persistence:** the active workspace, saved drawings and explicitly saved memories are stored in this browser. Memories can be inspected and cleared in Workspace Profile; they do not sync across devices.
- **MediaPipe presence detection:** the Presence button loads face detection only after the user enables the camera. No camera starts automatically.
- **Speech output:** Phonon 31M TTS loads on demand when Sir Vibe speaks; browser speech synthesis is the fallback if Phonon cannot load.
- **Speech input:** voice recognition is opt-in. The default path uses MediaPipe + Moonshine Tiny locally; browser speech recognition remains a fallback.

## AI provider is optional

The whiteboard, drawings library, companion and local demo do **not** require an OpenRouter key. The optional live model provider adds open-ended reasoning and tool-based drawing across a much wider range of subjects. Its system instructions emphasize worked maths, verification, clear labels and using the canvas when a visual explanation improves understanding.

To enable it later, set these server-side variables:

    OPENROUTER_API_KEY=
    Primary_Decision_Model=provider/model-id\n    LLM_Model=provider/model-id\n    OPENROUTER_MODEL=provider/model-id

Never prefix the key with `VITE_` or expose it in browser code. In Workspace Profile, you can override the default model for this browser by pasting an OpenRouter model ID (for example, `provider/model-name`) or its model-page URL. The selected model is sent to the server with chat requests as the only model for that request; eSirVibe will not silently switch to an older server-configured model if the selected model is rate-limited or unavailable. Clear the field with **Server default** to use the Vercel-configured model fallback order. A valid pasted ID or model URL is applied immediately and saved only in the current browser; the OpenRouter API key remains server-side.

The built-in no-key maths solver is intentionally limited to simple linear equations. More advanced algebra, calculus, geometry and subject-specific explanations use the optional reasoning model.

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

- `@mediapipe/tasks-vision` loads the face detector when Presence is enabled. Detection runs locally in the browser. Camera access is opt-in and no video is uploaded or stored by this feature.
- `phonon-tts` powers local Phonon 31M text-to-speech. The model is not downloaded on app startup; it loads only when a voice reply is requested. If Phonon cannot load, browser speech synthesis is the fallback.
- MediaPipe Tasks Audio + Moonshine Tiny power local speech recognition; speech model assets load when the user starts voice or explicitly prepares local models.
- Face detection assets load only when the user enables camera presence.

## Persistence

Drawings, the active workspace and explicitly saved memories are stored in browser local storage. Supabase is not used. Firebase Authentication and Firestore are not currently connected, so there is no account-based or cross-device memory sync.

The current storage key is:

- `esirvibe.workspace.drawings.v1`

The previous TalkToMe canvas key is still read as a board-only import so existing canvas content can be recovered, but semantic nodes and their graph UI are no longer part of the workspace.
