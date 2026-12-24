/**
 * Playback-aware voice activity thresholds.
 *
 * The microphone remains active while the assistant speaks so the user can
 * interrupt. Raise the amplitude threshold during playback to reduce false
 * barge-ins caused by speaker echo.
 */
export function getVoiceActivityThreshold(
  noiseFloor: number,
  speechActive: boolean,
  playbackActive: boolean
): number {
  const safeNoiseFloor = Number.isFinite(noiseFloor) ? Math.max(0, noiseFloor) : 0;
  const baseline = speechActive
    ? Math.max(0.009, safeNoiseFloor * 2.1)
    : Math.max(0.014, safeNoiseFloor * 3.0);

  return baseline * (playbackActive ? 1.55 : 1);
}

export const VOICE_ACTIVITY_ONSET_MS = 180;

/**
 * Keep the stateful transcriber away from assistant playback. During playback,
 * ASR may resume only after VAD has independently identified user speech.
 */
export function shouldProcessVoiceChunk(playbackActive: boolean, speechActive: boolean): boolean {
  return !playbackActive || speechActive;
}

export function shouldAcceptVoiceTranscript(playbackActive: boolean, speechActive: boolean): boolean {
  return !playbackActive || speechActive;
}
