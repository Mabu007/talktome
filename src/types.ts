export type AgentState =
  | "idle"
  | "listening"
  | "thinking"
  | "speaking"
  | "interrupted"
  | "happy"
  | "curious"
  | "confused"
  | "laughing";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface PublicConfig {
  llmConfigured: boolean;
  model: string;
  sttConfigured: boolean;
}

export interface HealthInfo {
  ok: boolean;
  uptimeSeconds: number;
  rssMb: number;
  heapUsedMb: number;
}

export interface VoiceInfo {
  voiceId: string;
  displayName: string;
  locale: string;
}
