# eSirVibe production conversation audit

Audit target: `Mabu007/talktome` default branch at `1650b2383c1d7198605a3785e2b67a1452984e7b`.
Audit scope: `src/workspace.tsx`, `src/voice-input.ts`, `src/tts/`, `server/index.ts`, `src/sir-vibes.tsx`, tests and current architecture documentation.

This is a static code audit. The production Vercel deployment, real microphone, browser audio output and target-device performance were not executable from this repository review. Findings below distinguish code-confirmed behaviour from runtime measurements.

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

## Remaining implementation stages

1. **Conversation state:** centralize turn IDs, abort controllers, queue policy and state transitions; prevent stale async turns from writing into the active chat.
3. **Memory:** add authenticated user identity, conversation summaries and selective retrieval. Keep local persistence as an offline/cache layer, not the only durable store.
4. **Production protection:** add durable rate limits, request budgets, abuse controls and authentication/guest policy to chat and transcription endpoints.
5. **First-run and UX:** make a first text/voice conversation possible before downloading optional local models; make camera preparation opt-in.
6. **Measurement:** add timings for transcript finalization, model TTFT, first audio, audio gaps, cancellation and memory use; benchmark the actual Celeron N4020 / 4 GB device.
7. **Documentation cleanup:** align README, architecture and performance notes with the actual Phonon + Moonshine implementation; remove or explicitly archive obsolete Kokoro references.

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
