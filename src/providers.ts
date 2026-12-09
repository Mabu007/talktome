import type { ChatMessage, VoiceInfo } from "./types";

export interface SpeechToTextProvider {
  start(mode: "browser" | "hosted", hostedEnabled: boolean): Promise<void>;
  setMuted(muted: boolean): void;
  stop(): Promise<void>;
}

export interface TextToSpeechProvider {
  readonly loaded: boolean;
  readonly availableVoices: VoiceInfo[];
  load(onStatus?: (message: string) => void): Promise<void>;
  setVoice(voiceId: string): void;
  setSpeakingRate(rate: number): void;
  cancel(): void;
  unload(): Promise<void>;
}

export interface VoiceActivityDetector {
  setPlaybackActive(active: boolean): void;
}

export interface FacePresenceProvider {
  start(): Promise<void>;
  stop(): Promise<void>;
}

export type LanguageModelEvent =
  | { type: "delta"; text: string }
  | { type: "tool"; name: string }
  | { type: "error"; message: string }
  | { type: "done" };

export interface LanguageModelProvider {
  stream(messages: ChatMessage[], signal: AbortSignal): AsyncGenerator<LanguageModelEvent>;
}
