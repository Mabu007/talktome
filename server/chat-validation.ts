export type SafeChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type TutorContext = {
  subject: string;
  topic: string;
  level: string;
  mode: "Explain" | "Practice" | "Summarise" | "Homework help";
};

const allowedModes = new Set(["Explain", "Practice", "Summarise", "Homework help"]);

export function parseChatMessages(value: unknown): SafeChatMessage[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("Send a question to start your study session.");
  }
  return value.slice(-24).map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("A conversation message is invalid.");
    }
    const message = item as Record<string, unknown>;
    if (message.role !== "user" && message.role !== "assistant") {
      throw new Error("Only learner and tutor messages are accepted.");
    }
    if (typeof message.content !== "string" || !message.content.trim()) {
      throw new Error("A conversation message cannot be empty.");
    }
    if (message.content.length > 8000) {
      throw new Error("A conversation message is too long.");
    }
    return { role: message.role, content: message.content.trim() };
  });
}

export function parseTutorContext(value: unknown): TutorContext {
  const input = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};

  const clean = (item: unknown, fallback: string, max: number) =>
    typeof item === "string" && item.trim() ? item.trim().slice(0, max) : fallback;

  const requestedMode = clean(input.mode, "Explain", 40);
  return {
    subject: clean(input.subject, "General learning", 80),
    topic: clean(input.topic, "", 160),
    level: clean(input.level, "Self-study", 60),
    mode: (allowedModes.has(requestedMode) ? requestedMode : "Explain") as TutorContext["mode"]
  };
}
