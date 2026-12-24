export type WorkspaceInteractionMode = "chat" | "voice";

/**
 * Text chat is intentionally silent. TTS is reserved for the voice workspace,
 * with optional spoken responses only when the user has enabled them.
 */
export function shouldSpeakForPrompt(
  mode: WorkspaceInteractionMode,
  fromVoice: boolean,
  voiceActive: boolean,
  audioRepliesEnabled: boolean
): boolean {
  if (mode === "chat") return false;
  return fromVoice ? voiceActive : audioRepliesEnabled;
}
