import type { AgentState } from "./types";

const STATE_LABELS: Record<AgentState, string> = {
  idle: "Ready when you are",
  listening: "I’m listening",
  thinking: "Let me think",
  speaking: "Speaking",
  interrupted: "Go ahead",
  happy: "That’s lovely",
  curious: "Tell me more",
  confused: "I’m not quite following",
  laughing: "That’s funny"
};

export class CharacterController {
  private state: AgentState = "idle";
  private presence = -1;

  constructor(
    private readonly stage: HTMLElement,
    private readonly stateLabel: HTMLElement,
    private readonly presenceLabel: HTMLElement,
    private readonly presenceDot: HTMLElement
  ) {}

  setState(state: AgentState): void {
    this.state = state;
    this.stage.dataset.state = state;
    this.stateLabel.textContent = STATE_LABELS[state];
  }

  setEmotion(emotion: "neutral" | "happy" | "curious" | "confused" | "laughing"): void {
    this.stage.dataset.emotion = emotion;
  }

  setMouthLevel(level: number): void {
    this.stage.style.setProperty("--mouth-open", String(Math.min(1, Math.max(0, level))));
  }

  setPresence(faceCount: number): void {
    this.presence = faceCount;
    if (faceCount < 0) {
      this.stage.dataset.presence = "unknown";
      this.presenceDot.classList.remove("is-present", "is-away");
      this.presenceLabel.textContent = "Camera off · You are in control";
      return;
    }
    const present = faceCount > 0;
    this.stage.dataset.presence = present ? "present" : "away";
    this.presenceDot.classList.toggle("is-present", present);
    this.presenceDot.classList.toggle("is-away", !present);
    this.presenceLabel.textContent = present
      ? (faceCount === 1 ? "You’re here" : faceCount + " faces in view")
      : "No face in view";
  }

  get currentState(): AgentState {
    return this.state;
  }
}
