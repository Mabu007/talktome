import "./styles.css";
import { AudioPlaybackController } from "./audio-playback";
import { CameraPresenceProvider } from "./camera";
import { CharacterController } from "./character";
import { HttpLanguageModelProvider } from "./llm-client";
import { PhraseBuffer } from "./phrase-buffer";
import { KokoroSpeechProvider } from "./tts/kokoro";
import { VoiceInputController } from "./voice-input";
import type { AgentState, ChatMessage, HealthInfo, PublicConfig } from "./types";

const byId = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error("Missing UI element: " + id);
  return element as T;
};

const backendStatus = byId<HTMLElement>("backend-status");
const stateIndicator = byId<HTMLElement>("state-indicator");
const stateLabel = byId<HTMLElement>("state-label");
const presenceLabel = byId<HTMLElement>("presence-label");
const presenceDot = byId<HTMLElement>("presence-dot");
const transcript = byId<HTMLElement>("transcript");
const startButton = byId<HTMLButtonElement>("start-button");
const stopButton = byId<HTMLButtonElement>("stop-button");
const muteButton = byId<HTMLButtonElement>("mute-button");
const cameraButton = byId<HTMLButtonElement>("camera-button");
const cameraButtonLabel = byId<HTMLElement>("camera-button-label");
const cameraPreview = byId<HTMLVideoElement>("camera-preview");
const micStatus = byId<HTMLElement>("mic-status");
const interimText = byId<HTMLElement>("interim-text");
const messageForm = byId<HTMLFormElement>("message-form");
const messageInput = byId<HTMLInputElement>("message-input");
const clearButton = byId<HTMLButtonElement>("clear-button");
const voiceSelect = byId<HTMLSelectElement>("voice-select");
const speedRange = byId<HTMLInputElement>("speed-range");
const speedValue = byId<HTMLElement>("speed-value");
const sttSelect = byId<HTMLSelectElement>("stt-select");
const ttsStatus = byId<HTMLElement>("tts-status");
const backendMemory = byId<HTMLElement>("backend-memory");
const browserMemory = byId<HTMLElement>("browser-memory");
const unloadVoiceButton = byId<HTMLButtonElement>("unload-voice-button");

const HISTORY_KEY = "talktome.history.v1";
const SETTINGS_KEY = "talktome.settings.v1";
const MAX_HISTORY = 30;

let config: PublicConfig = { llmConfigured: false, model: "not configured", sttConfigured: false };
let messages: ChatMessage[] = [];
let conversationActive = false;
let microphoneMuted = false;
let cameraActive = false;
let currentAbort: AbortController | null = null;
let turnNumber = 0;
let unloadTimer = 0;
let voiceInput: VoiceInputController | null = null;

const savedSettings = (() => {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") as {
      voiceId?: string;
      speed?: number;
      sttMode?: "browser" | "hosted";
    };
  } catch {
    return {};
  }
})();

const character = new CharacterController(
  byId("character-stage"),
  stateLabel,
  presenceLabel,
  presenceDot
);

const playback = new AudioPlaybackController(
  (level) => character.setMouthLevel(level),
  () => {
    voiceInput?.setPlaybackActive(true);
    if (conversationActive) setAgentState("speaking");
  },
  () => {
    voiceInput?.setPlaybackActive(false);
    if (conversationActive && !currentAbort) setAgentState("listening");
  }
);

const tts = new KokoroSpeechProvider(playback);
tts.setSpeakingRate(typeof savedSettings.speed === "number" ? savedSettings.speed : 1);
const llm = new HttpLanguageModelProvider();

voiceInput = new VoiceInputController({
  onTranscript: (text) => {
    interimText.textContent = "";
    if (conversationActive) void handleUserMessage(text);
  },
  onInterim: (text) => {
    interimText.textContent = text ? "“" + text + "”" : "";
  },
  onActivity: (active) => {
    if (active && conversationActive) {
      if (character.currentState === "speaking" || character.currentState === "thinking") {
        interruptCurrentTurn();
      }
      setAgentState("listening");
    } else if (!active && conversationActive && character.currentState === "listening") {
      setAgentState("thinking");
    }
  },
  onStatus: (status) => {
    micStatus.innerHTML = '<span class="tiny-dot"></span> ' + escapeHtml(status);
  },
  onError: (message) => showNotice(message, "warning")
});

const camera = new CameraPresenceProvider(
  cameraPreview,
  (count) => character.setPresence(count),
  (status) => {
    if (status.toLowerCase().includes("failed")) showNotice(status, "warning");
  }
);

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character] || character);
}

function setAgentState(state: AgentState): void {
  character.setState(state);
  stateIndicator.dataset.state = state;
}

function showNotice(message: string, kind: "warning" | "info" = "info"): void {
  const notice = document.createElement("div");
  notice.className = "notice notice-" + kind;
  notice.textContent = message;
  transcript.appendChild(notice);
  transcript.scrollTop = transcript.scrollHeight;
}

function saveHistory(): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(messages.slice(-MAX_HISTORY)));
  } catch {
    // Storage failures must not prevent a conversation.
  }
}

function saveSettings(): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      voiceId: voiceSelect.value,
      speed: Number(speedRange.value),
      sttMode: sttSelect.value
    }));
  } catch {
    // Settings still apply for this page session.
  }
}

function renderMessage(message: ChatMessage, pending = false): HTMLElement {
  const row = document.createElement("article");
  row.className = "message-row message-" + message.role;
  const avatar = document.createElement("span");
  avatar.className = "message-avatar";
  avatar.textContent = message.role === "assistant" ? "t" : "you";
  const content = document.createElement("div");
  content.className = "message-content";
  const label = document.createElement("span");
  label.className = "message-author";
  label.textContent = message.role === "assistant" ? "TALK TO ME" : "YOU";
  const body = document.createElement("p");
  body.className = "message-body";
  body.textContent = message.content;
  if (pending) body.classList.add("message-pending");
  content.append(label, body);
  row.append(avatar, content);
  return row;
}

function appendMessage(message: ChatMessage, pending = false): HTMLElement {
  transcript.querySelector(".welcome-card")?.remove();
  const row = renderMessage(message, pending);
  transcript.appendChild(row);
  transcript.scrollTop = transcript.scrollHeight;
  return row.querySelector(".message-body") as HTMLElement;
}

function restoreHistory(): void {
  try {
    const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]") as ChatMessage[];
    if (!Array.isArray(saved)) return;
    messages = saved.filter((message) =>
      message && (message.role === "user" || message.role === "assistant") &&
      typeof message.content === "string"
    ).slice(-MAX_HISTORY);
    if (messages.length) {
      transcript.innerHTML = "";
      for (const message of messages) transcript.appendChild(renderMessage(message));
      transcript.scrollTop = transcript.scrollHeight;
    }
  } catch {
    messages = [];
  }
}

async function loadConfiguration(): Promise<void> {
  try {
    const response = await fetch("/api/config");
    if (!response.ok) throw new Error("Backend unavailable");
    config = await response.json() as PublicConfig;
    backendStatus.textContent = config.llmConfigured ? "AI ready" : "Add LLM key";
    backendStatus.dataset.status = config.llmConfigured ? "ready" : "warning";
    if (!config.llmConfigured) {
      showNotice("Add LLM_BASE_URL, LLM_API_KEY and LLM_MODEL to .env before starting a conversation.", "warning");
    }
    const hostedOption = sttSelect.querySelector('option[value="hosted"]') as HTMLOptionElement;
    hostedOption.disabled = !config.sttConfigured;
    if (!config.sttConfigured && sttSelect.value === "hosted") sttSelect.value = "browser";
  } catch {
    backendStatus.textContent = "Backend offline";
    backendStatus.dataset.status = "warning";
    showNotice("The Node backend is not reachable. Start it with npm run dev.", "warning");
  }
}

async function loadHealth(): Promise<void> {
  try {
    const response = await fetch("/api/health");
    if (!response.ok) return;
    const health = await response.json() as HealthInfo;
    backendMemory.textContent = health.rssMb + " MB RSS";
  } catch {
    backendMemory.textContent = "Unavailable";
  }
  const performanceMemory = (performance as Performance & {
    memory?: { usedJSHeapSize: number };
  }).memory;
  browserMemory.textContent = performanceMemory
    ? Math.round(performanceMemory.usedJSHeapSize / 1024 / 1024) + " MB heap"
    : "Not exposed by browser";
}

async function loadVoiceModel(): Promise<void> {
  if (tts.loaded && voiceSelect.disabled === false) return;
  try {
    await tts.load((message) => {
      ttsStatus.textContent = message;
    });
    ttsStatus.textContent = tts.usingBrowserFallback ? "Browser voice ready" : "Kokoro loaded";
    voiceSelect.disabled = false;
    voiceSelect.innerHTML = "";
    const voices = tts.availableVoices.filter((voice) =>
      tts.usingBrowserFallback || voice.locale.toLowerCase().startsWith("en")
    );
    for (const voice of voices) {
      const option = document.createElement("option");
      option.value = voice.voiceId;
      option.textContent = voice.displayName + " · " + voice.locale;
      voiceSelect.appendChild(option);
    }
    if (!voices.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "System default voice";
      voiceSelect.appendChild(option);
    }
    const preferred = voices.some((voice) => voice.voiceId === savedSettings.voiceId)
      ? savedSettings.voiceId
      : (voices.some((voice) => voice.voiceId === "af_heart") ? "af_heart" : voices[0]?.voiceId);
    if (preferred) voiceSelect.value = preferred;
    tts.setVoice(voiceSelect.value);
    saveSettings();
  } catch (error) {
    ttsStatus.textContent = "Load failed";
    showNotice(
      "Local Kokoro could not load: " +
      (error instanceof Error ? error.message : "unknown error") +
      ". Text chat remains available.",
      "warning"
    );
  }
}

function interruptCurrentTurn(): void {
  turnNumber += 1;
  currentAbort?.abort();
  currentAbort = null;
  tts.cancel();
  setAgentState("interrupted");
}

async function handleUserMessage(rawText: string): Promise<void> {
  const text = rawText.trim();
  if (!text) return;
  if (!config.llmConfigured) {
    showNotice("The language model is not configured. Add your provider settings in .env.", "warning");
    return;
  }
  if (character.currentState === "speaking" || character.currentState === "thinking") {
    interruptCurrentTurn();
  }
  const userMessage: ChatMessage = { role: "user", content: text };
  messages.push(userMessage);
  messages = messages.slice(-MAX_HISTORY);
  saveHistory();
  appendMessage(userMessage);
  await runAssistantTurn();
}

async function runAssistantTurn(): Promise<void> {
  const thisTurn = ++turnNumber;
  const controller = new AbortController();
  currentAbort = controller;
  setAgentState("thinking");

  const assistantBody = appendMessage({ role: "assistant", content: "" }, true);
  const phraseBuffer = new PhraseBuffer(28, 168);
  const pendingPhrases: string[] = [];
  const speechTurn: { current: Awaited<ReturnType<KokoroSpeechProvider["openTurn"]>> | null } = { current: null };
  let speechSetup: Promise<void> | null = null;
  let assistantText = "";

  const prepareSpeech = (): Promise<void> => {
    if (speechSetup) return speechSetup;
    speechSetup = tts.openTurn().then((turn) => {
      if (thisTurn !== turnNumber || controller.signal.aborted) return;
      speechTurn.current = turn;
      for (const phrase of pendingPhrases.splice(0)) speechTurn.current.pushText(phrase + " ");
    }).catch((error) => {
      ttsStatus.textContent = "Voice unavailable";
      showNotice(
        "Kokoro is unavailable; this response will be text-only. " +
        (error instanceof Error ? error.message : ""),
        "warning"
      );
    });
    return speechSetup;
  };

  void prepareSpeech();

  try {
    for await (const event of llm.stream(messages.slice(-18), controller.signal)) {
      if (thisTurn !== turnNumber) return;
      if (event.type === "delta") {
        assistantText += event.text;
        assistantBody.textContent = assistantText;
        character.setEmotion(inferEmotion(assistantText));
        assistantBody.classList.remove("message-pending");
        transcript.scrollTop = transcript.scrollHeight;
        pendingPhrases.push(...phraseBuffer.push(event.text));
        if (speechTurn.current) {
          for (const phrase of pendingPhrases.splice(0)) speechTurn.current.pushText(phrase + " ");
        }
      } else if (event.type === "tool") {
        showToolEvent(event.name);
      } else if (event.type === "error") {
        throw new Error(event.message);
      }
    }

    pendingPhrases.push(...phraseBuffer.flush());
    if (speechSetup) await speechSetup;
    if (thisTurn !== turnNumber || controller.signal.aborted) return;

    if (speechTurn.current) {
      for (const phrase of pendingPhrases.splice(0)) speechTurn.current.pushText(phrase);
      await speechTurn.current.finish();
      await playback.waitForIdle();
    } else {
      assistantBody.classList.remove("message-pending");
    }

    if (!assistantText.trim()) {
      assistantBody.textContent = "I didn’t get a response. Please try again.";
    } else {
      messages.push({ role: "assistant", content: assistantText });
      messages = messages.slice(-MAX_HISTORY);
      saveHistory();
    }

    if (thisTurn === turnNumber) {
      currentAbort = null;
      setAgentState(conversationActive ? "listening" : "idle");
    }
  } catch (error) {
    if (controller.signal.aborted || thisTurn !== turnNumber) return;
    assistantBody.classList.remove("message-pending");
    assistantBody.textContent = "I hit a problem: " +
      (error instanceof Error ? error.message : "unknown error");
    currentAbort = null;
    setAgentState(conversationActive ? "listening" : "idle");
  }
}

function inferEmotion(text: string): "neutral" | "happy" | "curious" | "confused" | "laughing" {
  if (/\b(lol|haha|hahaha|that's hilarious|that is hilarious)\b/i.test(text)) return "laughing";
  if (/\b(glad|great|awesome|wonderful|happy to|love that)\b/i.test(text)) return "happy";
  if (/\b(not sure|confusing|confused|sorry)\b/i.test(text)) return "confused";
  if (text.trim().endsWith("?") || /\b(curious|wonder|interesting)\b/i.test(text)) return "curious";
  return "neutral";
}

function showToolEvent(name: string): void {
  const tool = document.createElement("div");
  tool.className = "tool-event";
  tool.textContent = name === "get_local_time" ? "Checking local time" : "Using an approved tool";
  transcript.appendChild(tool);
  transcript.scrollTop = transcript.scrollHeight;
}

async function startConversation(): Promise<void> {
  if (conversationActive) return;
  try {
    await playback.unlock();
  } catch {
    showNotice("Audio could not be enabled. Check browser audio permissions.", "warning");
  }

  conversationActive = true;
  startButton.disabled = true;
  stopButton.disabled = false;
  muteButton.disabled = false;
  setAgentState("listening");
  micStatus.innerHTML = '<span class="tiny-dot tiny-dot-live"></span> Starting microphone';

  window.clearTimeout(unloadTimer);
  void loadVoiceModel();

  try {
    await voiceInput?.start(sttSelect.value as "browser" | "hosted", config.sttConfigured);
  } catch (error) {
    showNotice(
      "Microphone could not start: " +
      (error instanceof Error ? error.message : "permission denied"),
      "warning"
    );
    micStatus.textContent = "Mic unavailable";
  }
}

async function stopConversation(): Promise<void> {
  conversationActive = false;
  currentAbort?.abort();
  currentAbort = null;
  turnNumber += 1;
  tts.cancel();
  await voiceInput?.stop();
  startButton.disabled = false;
  stopButton.disabled = true;
  muteButton.disabled = true;
  microphoneMuted = false;
  muteButton.classList.remove("is-muted");
  byId<HTMLElement>("mute-symbol").textContent = "◖";
  micStatus.innerHTML = '<span class="tiny-dot"></span> Mic off';
  interimText.textContent = "";
  setAgentState("idle");

  unloadTimer = window.setTimeout(() => {
    if (!conversationActive) {
      void tts.unload();
      ttsStatus.textContent = "Unloaded";
      voiceSelect.disabled = true;
    }
  }, 180000);
}

startButton.addEventListener("click", () => void startConversation());
stopButton.addEventListener("click", () => void stopConversation());

muteButton.addEventListener("click", () => {
  microphoneMuted = !microphoneMuted;
  voiceInput?.setMuted(microphoneMuted);
  muteButton.classList.toggle("is-muted", microphoneMuted);
  byId<HTMLElement>("mute-symbol").textContent = microphoneMuted ? "×" : "◖";
  muteButton.title = microphoneMuted ? "Unmute microphone" : "Mute microphone";
  micStatus.innerHTML = microphoneMuted
    ? '<span class="tiny-dot tiny-dot-muted"></span> Mic muted'
    : '<span class="tiny-dot tiny-dot-live"></span> Mic live';
});

cameraButton.addEventListener("click", async () => {
  if (cameraActive) {
    await camera.stop();
    cameraActive = false;
    cameraButton.classList.remove("is-active");
    cameraButton.setAttribute("aria-pressed", "false");
    cameraPreview.classList.remove("is-visible");
    cameraButtonLabel.textContent = "Turn camera on";
    return;
  }

  cameraButton.disabled = true;
  try {
    await camera.start();
    cameraActive = true;
    cameraButton.classList.add("is-active");
    cameraButton.setAttribute("aria-pressed", "true");
    cameraPreview.classList.add("is-visible");
  } catch (error) {
    cameraActive = false;
    showNotice(
      "Camera unavailable: " +
      (error instanceof Error ? error.message : "permission denied"),
      "warning"
    );
  } finally {
    cameraButton.disabled = false;
    cameraButtonLabel.textContent = cameraActive ? "Turn camera off" : "Turn camera on";
  }
});

messageForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const value = messageInput.value.trim();
  if (!value) return;
  messageInput.value = "";
  void playback.unlock();
  void handleUserMessage(value);
});

clearButton.addEventListener("click", () => {
  interruptCurrentTurn();
  messages = [];
  saveHistory();
  transcript.innerHTML =
    '<div class="welcome-card"><div class="welcome-avatar">t</div><div><strong>Fresh start.</strong><p>What would you like to talk about?</p></div></div>';
  setAgentState(conversationActive ? "listening" : "idle");
});

voiceSelect.addEventListener("change", () => {
  tts.setVoice(voiceSelect.value);
  saveSettings();
});

speedRange.addEventListener("input", () => {
  const speed = Number(speedRange.value);
  speedValue.textContent = speed.toFixed(2).replace(/0$/, "") + "×";
  tts.setSpeakingRate(speed);
  if (tts.loaded) ttsStatus.textContent = "Speed saved · applies on next reply";
  saveSettings();
});

sttSelect.addEventListener("change", () => {
  saveSettings();
  if (conversationActive) {
    void voiceInput?.stop().then(() =>
      voiceInput?.start(sttSelect.value as "browser" | "hosted", config.sttConfigured)
    ).catch((error) => showNotice(
      error instanceof Error ? error.message : "Could not switch speech recognition mode.",
      "warning"
    ));
  }
});

unloadVoiceButton.addEventListener("click", async () => {
  await tts.unload();
  ttsStatus.textContent = "Unloaded";
  voiceSelect.disabled = true;
});

function applySavedSettings(): void {
  if (typeof savedSettings.speed === "number") {
    speedRange.value = String(Math.min(1.2, Math.max(0.8, savedSettings.speed)));
    speedValue.textContent = Number(speedRange.value).toFixed(2).replace(/0$/, "") + "×";
    tts.setSpeakingRate(Number(speedRange.value));
  }
  if (savedSettings.sttMode) sttSelect.value = savedSettings.sttMode;
}

restoreHistory();
applySavedSettings();
void loadConfiguration();
void loadHealth();
window.setInterval(() => void loadHealth(), 15000);

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}
