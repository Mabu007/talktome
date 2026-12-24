# eSirVibe production conversation audit

Audit target: `Mabu007/talktome` default branch at `1650b2383c1d7198605a3785e2b67a1452984e7b`.
Audit scope: `src/workspace.tsx`, `src/voice-input.ts`, `src/tts/`, `server/index.ts`, `src/sir-vibes.tsx`, tests and current architecture documentation.

This began as a static code audit. The branch has since been deployed to a Vercel preview and its build/test gate passed. The real microphone, browser audio output and target-device performance have not been exercised here; those findings remain runtime validation items.

## Executive assessment

The application has a working foundation for a conversational assistant: streamed LLM text, a voice input controller, VAD, Phonon TTS, conversation sessions, local persistence, and whiteboard tools. The main weakness is that the voice pipeline is not yet a genuinely interruptible, low-latency conversational loop.

## Confirmed findings

| Priority | Area | Finding | Consequence |
|---|---|---|---|
| P0 | Turn-taking | `speakVoiceReply()` called `setMuted(true)` for the full spoken reply. | The microphone track was disabled during TTS; VAD could not hear a user interruption. |
| P0 | Response latency | `processPrompt()` waits for the full model/tool loop, then calls `speakVoiceReply()`. | The user receives streamed text but no speech until the model has completed the response. |
| P1 | Speech feedback | Browser ASR remained a separate recognition path, while MediaPipe consumed 200 ms chunks. | Assistant audio must be excluded from ASR when the microphone remains open for barge-in. |
| P1 | Memory | Drawings, chat sessions and histories persist in browser `localStorage`. | No cross-device sync, account-level memory or server-side retrieval exists in this code path. |
| P1 | First-run friction | First-run setup opens until completed and offers to prepare STT, TTS and camera assets together. | Users can encounter model downloads for optional capabilities before a first conversation. |
| P1 | Production protection | `/api/chat` and `/api/transcribe` are exposed without application-level user authentication or a durable shared rate limiter. | Public callers may consume configured provider capacity; this needs protection before wider public traffic. |
| P1 | Observability | No end-to-end measures are emitted for STT finalization, model time-to-first-token, first audio, playback gaps or barge-in latency. | Conversation quality cannot be optimized from evidence yet. |
| P2 | Documentation | Architecture/performance docs still describe Kokoro/Parakeet in places, while the active workspace uses `phonon-tts` and Moonshine Tiny. | Deployment and performance guidance can mislead future changes. |
| P2 | Companion | Sir Vibe exposes idle/listening/thinking/speaking moods and a voice-level mouth prop. | Visual speaking state exists, but animation quality should be checked against real playback levels. |
| P2 | Legacy code | `src/tts/kokoro.ts` remains in the tree, while the current workspace imports `phonon-tts` directly. | Confirm whether the old adapter is dead code before removing it. |

## Stage 1 implemented in this branch

- Keep the microphone and VAD active while TTS is playing.
- Pause browser speech recognition during playback so it does not transcribe Sir Vibe.
- Pause MediaPipe ASR chunk processing during playback, while preserving microphone analysis for interruption detection.
- Preserve the existing 1.55 playback echo guard and 180 ms VAD onset; no additional interruption delay is introduced.
- Abort the active model turn and TTS playback when voice activity is detected during assistant playback.
- Add pure VAD helper tests.

## Implemented stages on `conversation-hardening/phase-1-barge-in`

1. **Barge-in:** the mic/VAD stays live during assistant audio; browser and MediaPipe ASR ignore assistant playback; voice onset aborts model generation and scheduled audio.
2. **Incremental speech:** LLM text is buffered into phrases and queued to Phonon while generation continues. One phrase is spoken at a time. The pinned TTS API accepts per-text streams, so this is phrase-level, not token-level TTS streaming.
3. **First-run friction:** the first-use model-download modal is no longer blocking; local STT/TTS preparation is optional; camera assets remain lazy.
4. **Local memory:** explicit remember/search/forget tools and profile controls; memory is browser-local, bounded and user-removable.
5. **Build verification:** Vercel's build command runs unit tests, TypeScript checking and the production Vite bundle. The current preview passed 13 tests and reached READY.

## Remaining before production release

1. **Authentication and durable abuse controls:** protect `/api/chat` and `/api/transcribe` with a verified user/guest identity, distributed rate limits and request budgets. The current public endpoints are not yet protected by those controls.
2. **Cloud memory:** add Firebase Authentication + Firestore only after identity providers and database rules are configured and verified. Current memory is device-local.
3. **End-to-end observability:** add client timings for STT finalization, first audio, playback gaps and interruption latency. Server logs now capture model first-output time, request duration, model attempts and tool-call count without logging prompts.
4. **Conversation UX:** test the default voice dock and chat panel on desktop/mobile; decide whether to make chat transcript persistently visible in voice mode.
5. **Runtime device testing:** exercise microphone, speakers/headphones, interruptions and local models on the target Celeron N4020 / 4 GB machine. Preview build success does not prove real-time audio quality.
6. **Documentation and dependency cleanup:** align architecture/performance docs with Phonon + Moonshine and decide whether the unused Kokoro adapter can be removed.
7. **Bundle and dependency review:** review the existing large client chunks and the 12 npm audit findings before a public release.

## Acceptance criteria for Stage 1

- The VAD remains active during assistant audio playback.
- Browser/MediaPipe recognition does not turn assistant playback into a new user prompt.
- A user voice onset during playback cancels both the current LLM request and current audio.
- Playback completion resumes speech recognition.
- VAD helper tests and the repository's existing test/build pipeline pass.

## Runtime validation still required

Test on current Chrome/Chromium and the intended Linux device:
- Interrupt at the beginning, middle and end of a spoken response.
- Speak at low, normal and loud volume while assistant audio plays.
- Test with speakers and headphones, in a quiet room and a noisy room.
- Verify no assistant-voice transcripts enter chat history.
- Measure speech onset-to-audio-stop time and verify the first words of an interruption are captured.
- Test model failure, TTS failure, permission denial, mute, Stop and rapid voice on/off sequences.


## Stage 2 implemented in this branch: incremental spoken replies

- Added a serial phrase queue so the TTS engine receives speakable phrases as the LLM streams them, rather than waiting for the complete answer/tool loop.
- Kept one TTS request active at a time; phrase order is preserved and requests do not overlap on the same local model.
- Reused the existing Phonon audio scheduler; browser speech remains the fallback per phrase.
- Speech queue cancellation is connected to the existing response abort and interruption path.
- Added unit tests for ordered playback, single-flight TTS, finish semantics, errors and cancellation.

The pinned `phonon-tts@0.9.0` API exposes `tts.stream(text, { signal })` as an async audio stream. This stage streams at sentence/phrase boundaries because this API accepts a text input per stream; it does not progressively accept token deltas into an already-open stream. A partial Phonon failure is not replayed through browser speech, avoiding duplicated words.

### Stage 2 runtime validation still required

- Confirm first audio starts before the model finishes a multi-sentence response.
- Confirm no sentence reordering or overlap during long responses.
- Interrupt during phrase generation, during audio playback and between phrases.
- Verify browser speech fallback does not double-speak a phrase after a partial Phonon failure.
- Verify voice input resumes after the final phrase and after cancellation.


## Stage 3 implemented in this branch: first-run friction

- First launch no longer opens a blocking setup dialog; text chat can start immediately.
- Optional model preparation remains accessible from Workspace Profile → Local Models.
- The preparation dialog now downloads speech recognition and Phonon voice only.
- Camera presence assets remain lazy and load only when the user turns on camera presence.


## Stage 4 implemented in this branch: opt-in on-device memory

- Added `memory_remember`, `memory_search` and `memory_forget` tools.
- The assistant is instructed to save only when the user explicitly asks, and never to store secrets or sensitive personal data.
- Memories are stored in browser local storage, included as bounded context and searchable on demand.
- The profile includes a memory count, per-item removal and a clear-all action.
- Storage is explicitly device-local; account authentication and cross-device synchronization are not implemented.


## Stage 5 implemented in this branch: server timing telemetry

- The chat API logs structured, prompt-free records for success, upstream error, partial stream failure and client abort.
- Metrics include model ID, model attempts, time to first output, total duration, streamed text chunk count and tool-call count.
- The logs do not include user prompts, message contents, memory content or provider credentials.
- A stream that fails after partial output now sends an SSE error instead of incorrectly reporting a successful `done` event.


## Stage 6 implemented in this branch: voice transcript access

- Voice mode now has a Transcript control that opens or hides the existing conversation panel without stopping the microphone.
- The chat panel can remain open while voice mode is active, so users can read the transcript and review prior turns while speaking.
- The text composer now accepts messages in voice mode as well as chat mode; configured audio replies can still speak the answer.


## Stage 7 implemented in this branch: interruption pre-roll

- The MediaPipe microphone capture keeps only the latest 200 ms PCM chunk while assistant playback is active.
- It does not feed speaker playback into the stateful transcription stream.
- When VAD independently confirms user speech, the saved chunk is fed first, followed by live chunks, preserving the opening portion of the interruption.
- ASR output is accepted during playback only while VAD has marked user speech as active.
- Added pure unit tests for the playback/VAD chunk and transcript gates.

This is a code-level mitigation. Opening-chunk capture, speaker echo rejection and transcript quality still require real microphone testing; the short pre-roll may contain some residual speaker audio in loudspeaker setups.


## Stage 8 implemented in this branch: stale-turn ownership

- Turn finalizers now compare their AbortController with the active controller before clearing shared busy/abort state or dequeuing the next voice prompt.
- Speech cleanup similarly checks ownership before resetting playback, preventing an older response from changing a newer response's audio state.
- Stop and Stop Voice explicitly reset the playback flag after cancelling the active speech.
- Added unit tests for current-turn ownership.


## Stage 9 implemented in this branch: client-side conversation timing

- The browser emits prompt-free `[esirvibe.turn]` events with total duration, first text, first audio, voice/text source, outcome and tool-call count.
- Voice input emits `[esirvibe.voice]` events for VAD-detected barge-in and speech-to-transcript finalization time.
- Events contain no prompt, transcript, saved memory, user identifier or credential.
- Together with Stage 5 server timing logs, this provides a first diagnostic baseline. It is console telemetry, not yet a durable analytics pipeline.


## Stage 10 implemented: restore a normal text-chat path

The reported browser console showed Phonon initialising during a text submission. Two causes were confirmed in code and Preview configuration:
- Text turns inherited `audioRepliesEnabled`, which defaulted to on. Text chat therefore created an AudioContext and entered the TTS queue.
- The Preview environment returned `llmConfigured: false`. It did not have `OPENROUTER_API_KEY` or a configured model variable, so the application returned a canned local-demo response instead of contacting an LLM.

Additional client defect:
- `streamCompletion()` wrapped both JSON parsing and the application callback in one `try/catch`. Errors deliberately thrown by the chat handler for server-sent `error` events were swallowed as though they were malformed JSON.

Fixes in this stage:
- Chat is now the first-run/default mode and opens the transcript panel.
- Text mode cannot initialise TTS, regardless of the saved audio preference. Audio replies default to off.
- Local demo responses are retained only for explicit visual-board requests. Ordinary text messages receive a clear configuration error when the deployment lacks an LLM.
- SSE parsing is extracted and now propagates server errors and rejects a stream that closes without a terminal `done` event.
- Settings now report `Not configured` instead of incorrectly presenting missing AI configuration as a usable local chat service.

Preview still requires a Preview-scoped OpenRouter key and model variable before actual AI replies can work. Production secrets were not copied or exposed.
