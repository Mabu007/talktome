# Architecture decisions

## V1 shape

eSirVibe is a browser-first application backed by a small Node.js HTTP server.

- The browser owns microphone capture, lightweight energy-based VAD, Sir Vibes (a state-driven SVG companion), audio playback and Kokoro inference.
- Node owns provider credentials, streamed LLM requests, an allowlisted tool registry and the optional hosted transcription proxy.
- Same-origin HTTP is used between the UI and backend. LLM responses are Server-Sent Events.
- Streamed response text is buffered into phrases and pushed into MediaPipe TextToSpeech.openStream. PCM chunks are scheduled on a single Web Audio timeline.
- Conversation text and settings stay in localStorage. Camera frames and microphone recordings are not persisted.

## Kokoro TTS

The primary browser voice uses Google MediaPipe Tasks Audio with the LiteRT-LM Kokoro-82M model bundle. The current JavaScript API includes openStream, pushText and finishInput, so incremental text input is used rather than issuing one synthesis request per token. If Kokoro cannot initialise, the adapter falls back to the browser/OS SpeechSynthesis engine. This fallback avoids a silent failure, although voice quality and availability depend on the device.

The app lazily loads the model after the user starts a conversation. It tries the GPU-oriented model only when WebGPU exists and falls back to the CPU model if initialization fails. Hardware compatibility is not assumed from WebGPU presence alone.

The referenced Kokoro model bundle is approximately 295 MB. Published model notes put CPU peak working memory in the region of 0.7–0.95 GB. That is a significant load on a 4 GB machine. The model is unloaded three minutes after stopping. Model weights are published under Apache-2.0.

## Speech recognition

The default adapter is browser SpeechRecognition when the browser exposes it. Browser speech recognition may use a browser-vendor network service and is not guaranteed to be offline.

Browser recognition restarts after normal engine session endings with a bounded backoff. Permission denial, missing capture devices and unsupported languages stop automatic retries and surface an actionable error. Hosted STT is optional and remains disabled unless STT_BASE_URL, STT_API_KEY and STT_MODEL are all set on the backend. The browser sends only a speech segment to the same-origin endpoint; the provider key never reaches the client. In-flight hosted transcription is aborted when the microphone is muted or stopped.

The recommended MediaPipe Audio Transcriber Parakeet bundle is about 615 MB before runtime overhead. Published mobile peak RAM figures are about 765–779 MB. Loading it beside Kokoro on a 4 GB Celeron would be an avoidable memory risk. A future local-STT experiment should be explicit, lazy-loaded, and benchmarked on the target PC before it becomes a default.

## VAD and interruptions

A small adaptive RMS/hysteresis VAD is used instead of a separate neural model in V1. It has no model download and samples the microphone analyser at roughly 22 Hz. Microphone capture requests echo cancellation, noise suppression and automatic gain control. The VAD raises its threshold while agent audio is playing to reduce speaker echo.

On barge-in, the client aborts the LLM request, cancels the Kokoro stream, stops scheduled audio and discards queued playback. This is practical turn-taking, not native full-duplex speech modelling. Acoustic echo performance depends on the browser and device.

## Communication and LiveKit

LiveKit Agents for Node.js and the browser SDK are viable current options for rooms, WebRTC media, telephony and remote orchestration. They are not required for this first single-user local-audio path. Browser-local Kokoro is intentionally not moved into a server pipeline, and same-origin HTTP streaming is enough to send LLM text to the local client. LiveKit would add signaling/media infrastructure without improving this use case. Revisit it for multi-device sessions, remote participants or telephony.

## LLM and tools

The backend accepts an OpenAI-compatible Chat Completions endpoint through environment variables. The browser never receives provider credentials. Content is streamed to the client as SSE.

Sir Vibes is rendered entirely as SVG: one flame head with three independently animated fire tongues, two blinking expressive eyes with moving pupils, and a programmatic mouth. The character has no body or limbs. React state drives expressions, pointer gaze, listening/thinking/speaking states and mouth movement; CSS keyframes flex the three flame tongues independently, and the tongues trail opposite the drag direction while the character moves; Kokoro playback levels synchronise the mouth where local audio is used. The character follows the selected semantic node, watches the pointer and can be repositioned by dragging its handle. Its Talk control reuses the workspace's existing microphone, model and speech output pipeline in either Chat or Voice mode.

The backend publishes a fixed allowlist of OpenAI-compatible tools to the selected model. The browser receives completed streamed tool calls and executes only named, supported operations against the active Excalidraw API. Board operations include text, shapes, arrows and flowcharts; selection editing and deletion; clearing; zoom-to-fit; board inspection; and local time. The agent cannot run shell commands, arbitrary JavaScript, filesystem operations or unrestricted browser automation.

## Camera and privacy

- Camera use is opt-in and requires browser permission.
- MediaPipe Face Detector processes frames in memory at about two checks per second.
- No identity matching, camera upload or video recording is implemented.
- Turning camera off stops all camera tracks and closes the detector.
- Microphone access is opt-in; Stop terminates the recognition engine, VAD timer and media tracks.
- LLM requests contain recent conversation text. Choose a provider whose privacy and retention terms fit the intended use.

## Known limitations

- Browser SpeechRecognition behaviour and network use vary by browser.
- Hosted STT is a configured optional fallback, not a bundled free model.
- Kokoro's first download is large and model load is not instant.
- Sir Vibes' mouth responds to audio amplitude where Kokoro audio is routed through the local playback analyser; it is not phoneme-aligned. Browser speech synthesis uses a timed speaking animation instead.
- The VAD may false-trigger in noisy rooms or fail to detect quiet interruptions.
- Performance measured on this integration environment is not a substitute for testing the Celeron N4020 / 4 GB target PC.
