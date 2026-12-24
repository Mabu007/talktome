/**
 * Playback-aware voice activity thresholds.
 *
 * The microphone remains active while the assistant speaks so the user can
 * interrupt. Increase the onset threshold during playback to reduce false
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

  // Retain the original 1.55 echo guard while avoiding a slower onset.
}

export const VOICE_ACTIVITY_ONSET_MS = 180;
