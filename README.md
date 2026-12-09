# TalkToMe

A low-cost, browser-first AI voice companion with local Kokoro speech generation, interruption-aware microphone capture, an animated SVG face and opt-in camera presence.

## Implemented in V1

- Responsive browser UI centred on an animated SVG character and transcript.
- Local Kokoro text-to-speech using MediaPipe Tasks Audio and its incremental streaming API, with browser speech synthesis as an automatic fallback when Kokoro cannot initialise.
- Phrase-level buffering between streamed LLM text and Kokoro.
- Web Audio PCM scheduling with amplitude-driven mouth movement and interrupt/clear behaviour.
- Browser SpeechRecognition adapter plus optional hosted STT proxy.
- Lightweight adaptive RMS VAD for speech activity and barge-in detection.
- Optional MediaPipe Face Detector, sampled at about two frames per second.
- Provider-independent OpenAI-compatible LLM endpoint with server-side credentials and SSE streaming.
- An allowlisted read-only demonstration tool for local time.
- Local transcript/settings persistence, backend health metrics and an offline app shell.
- TypeScript and Node.js only. No Python, Docker, GPU server or paid TTS dependency.

## Requirements

- Node.js 20.11 or newer.
- Chromium-based browser recommended.
- A configured OpenAI-compatible LLM endpoint.
- Microphone permission. Camera permission is optional.

## Run locally

Copy the environment example and add an API key and model name:

    cp .env.example .env

Set LLM_BASE_URL, LLM_API_KEY and LLM_MODEL in the .env file. Then run:

    npm install
    npm run dev

Open http://localhost:5173.

For production-style local serving:

    npm run build
    npm start

The Node server serves the built application at http://localhost:8787.

## Local Kokoro voice

The TTS model is not downloaded at app startup. Press Start talking to load it. The app tries the GPU-oriented bundle when WebGPU exists, then falls back to the CPU-compatible model if that delegate fails. The first download is approximately 295 MB. Keep disk and RAM headroom; close other heavy tabs on a 4 GB PC.

The voice selector is populated from the active speech engine. Kokoro runs in the browser; generated audio is not sent to the LLM provider. If the local model fails to load, TalkToMe uses the browser/OS speech synthesis engine so the conversation can still speak. Browser voice quality and available voices vary by device.

## Speech recognition

Browser SpeechRecognition is the default. It restarts with bounded backoff after normal session endings and stops retrying on permission, capture or unsupported-language errors. Availability and whether audio is sent to a vendor service depend on the browser implementation; it is not guaranteed to be offline. Hosted STT remains an optional provider fallback.

Hosted STT is optional. Set STT_BASE_URL, STT_API_KEY and STT_MODEL on the Node backend, then choose Hosted STT in settings. For compatible transcription APIs, STT_BASE_URL should be the full transcription endpoint URL. Hosted STT is not enabled by default.

The MediaPipe Parakeet model investigated for local STT is about 615 MB before runtime overhead and has published mobile peak memory around 765–779 MB. It is deliberately not loaded by default on the 4 GB target because it can compete with Kokoro. See docs/architecture.md.

## Provider configuration

LLM_BASE_URL is the provider API base URL, usually ending in /v1. LLM_API_KEY and LLM_MODEL are read only by the Node backend. The backend appends /chat/completions unless the full endpoint is already supplied.

Example values:
- LLM_BASE_URL=https://api.openai.com/v1
- LLM_API_KEY=your_key_here
- LLM_MODEL=gpt-4o-mini

Compatible providers can differ in their tool-call and token-limit support. Keys are never returned from /api/config.

## Network exposure

The backend and Vite development server bind to `127.0.0.1` by default. This keeps the unauthenticated LLM proxy local to the machine. Do not change `HOST` or `VITE_HOST` to a public interface or deploy this backend publicly without adding authentication, rate limiting and request quotas first.

## Privacy and permissions

- Microphone and camera are requested only after the user activates them.
- Camera frames are processed locally. No face identity matching, camera upload or video recording exists.
- Camera Off stops camera tracks and disposes the Face Detector.
- Browser and hosted speech-recognition modes are clearly distinguished.
- Hosted STT is disabled until server credentials are set.
- LLM requests include recent conversation text. Use a provider whose data policy suits your needs.
- Clear removes conversation history saved by this browser.

## Architecture and performance

Read docs/architecture.md for technical decisions and docs/performance.md for model sizes, cost formulas, hardware tests and current measurement status.

This repository integration has not been tested on the N4020 / 4 GB target PC. Publisher model measurements are not TalkToMe application benchmarks.

## Commands

- npm run dev — start Vite and the Node API.
- npm run check — run TypeScript validation.
- npm test — run PhraseBuffer tests.
- npm run build — type-check and build the frontend.
- npm start — serve dist from the Node backend.
