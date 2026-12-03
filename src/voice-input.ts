import type { SpeechToTextProvider, VoiceActivityDetector } from "./providers";

type SpeechResultEvent = {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0?: { transcript?: string } }>;
};

type SpeechRecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};

type SpeechRecognitionWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

type InputMode = "browser" | "hosted";

interface VoiceInputOptions {
  onTranscript: (text: string) => void;
  onInterim: (text: string) => void;
  onActivity: (active: boolean) => void;
  onStatus: (status: string) => void;
  onError: (message: string) => void;
}

export class VoiceInputController implements SpeechToTextProvider, VoiceActivityDetector {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private timeData: Float32Array | null = null;
  private speechRecognition: SpeechRecognitionLike | null = null;
  private active = false;
  private muted = false;
  private speechActive = false;
  private playbackActive = false;
  private aboveThresholdAt = 0;
  private belowThresholdAt = 0;
  private noiseFloor = 0.006;
  private vadTimer = 0;
  private finalTimer = 0;
  private pendingTranscript = "";
  private recorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private hostedEnabled = false;
  private mode: InputMode = "browser";

  constructor(private readonly options: VoiceInputOptions) {}

  async start(mode: InputMode, hostedEnabled: boolean): Promise<void> {
    if (this.active) return;
    this.mode = mode;
    this.hostedEnabled = hostedEnabled;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1
      }
    });

    this.context = new AudioContext();
    const source = this.context.createMediaStreamSource(this.stream);
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 512;
    source.connect(this.analyser);
    this.timeData = new Float32Array(this.analyser.fftSize);
    this.active = true;
    this.muted = false;
    this.vadTimer = window.setInterval(() => this.sampleVad(), 45);

    if (mode === "hosted") {
      if (!hostedEnabled) {
        this.options.onError("Hosted STT is not configured. Add STT_BASE_URL, STT_API_KEY and STT_MODEL on the server.");
      } else if (typeof MediaRecorder !== "undefined") {
        this.options.onStatus("Microphone ready · hosted STT enabled");
      } else {
        this.options.onError("This browser does not support MediaRecorder for hosted transcription.");
      }
      return;
    }

    const speechWindow = window as SpeechRecognitionWindow;
    const SpeechConstructor = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!SpeechConstructor) {
      this.options.onStatus(hostedEnabled
        ? "Browser speech unavailable · choose Hosted STT in settings"
        : "Browser speech unavailable · use text input or configure hosted STT");
      return;
    }

    const recognition = new SpeechConstructor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-ZA";
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => this.handleRecognitionResult(event);
    recognition.onerror = (event) => {
      if (event.error && event.error !== "no-speech" && event.error !== "aborted") {
        this.options.onError("Speech recognition: " + event.error);
      }
    };
    recognition.onend = () => {
      if (this.active && !this.muted) {
        try {
          recognition.start();
        } catch {
          // The speech engine may already be restarting.
        }
      }
    };
    this.speechRecognition = recognition;

    try {
      recognition.start();
      this.options.onStatus("Listening · browser speech recognition");
    } catch (error) {
      this.options.onError(error instanceof Error ? error.message : "Could not start speech recognition.");
    }
  }

  setPlaybackActive(active: boolean): void {
    this.playbackActive = active;
  }

  private handleRecognitionResult(event: SpeechResultEvent): void {
    let interim = "";
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      const transcript = result[0]?.transcript?.trim() || "";
      if (!transcript) continue;
      if (result.isFinal) this.pendingTranscript += (this.pendingTranscript ? " " : "") + transcript;
      else interim += transcript;
    }
    this.options.onInterim(interim);
    if (this.pendingTranscript) {
      window.clearTimeout(this.finalTimer);
      this.finalTimer = window.setTimeout(() => this.flushTranscript(), 720);
    }
  }

  private flushTranscript(): void {
    const text = this.pendingTranscript.trim();
    this.pendingTranscript = "";
    this.options.onInterim("");
    if (text && this.active && !this.muted) this.options.onTranscript(text);
  }

  private sampleVad(): void {
    if (!this.active || this.muted || !this.analyser || !this.timeData) return;
    this.analyser.getFloatTimeDomainData(this.timeData);
    let energy = 0;
    for (let index = 0; index < this.timeData.length; index += 1) {
      energy += this.timeData[index] * this.timeData[index];
    }
    const rms = Math.sqrt(energy / this.timeData.length);
    const echoGuard = this.playbackActive ? 1.55 : 1;
    const threshold = (this.speechActive
      ? Math.max(0.012, this.noiseFloor * 2.2)
      : Math.max(0.022, this.noiseFloor * 3.5)) * echoGuard;
    const now = performance.now();

    if (rms > threshold) {
      this.aboveThresholdAt = this.aboveThresholdAt || now;
      this.belowThresholdAt = 0;
      if (!this.speechActive && now - this.aboveThresholdAt > 180) this.beginSpeech();
    } else {
      this.aboveThresholdAt = 0;
      if (!this.speechActive) this.noiseFloor = this.noiseFloor * 0.97 + rms * 0.03;
      if (this.speechActive) {
        this.belowThresholdAt = this.belowThresholdAt || now;
        if (now - this.belowThresholdAt > 760) this.endSpeech();
      }
    }
  }

  private beginSpeech(): void {
    this.speechActive = true;
    this.options.onActivity(true);
    if (this.mode === "hosted" && this.hostedEnabled) this.beginRecording();
  }

  private endSpeech(): void {
    this.speechActive = false;
    this.belowThresholdAt = 0;
    this.options.onActivity(false);
    if (this.mode === "hosted" && this.hostedEnabled) this.endRecording();
  }

  private beginRecording(): void {
    if (!this.stream || typeof MediaRecorder === "undefined" || this.recorder?.state === "recording") return;
    this.recordedChunks = [];
    const preferred = "audio/webm;codecs=opus";
    const mimeType = MediaRecorder.isTypeSupported(preferred) ? preferred : "";
    this.recorder = mimeType ? new MediaRecorder(this.stream, { mimeType }) : new MediaRecorder(this.stream);
    this.recorder.ondataavailable = (event) => {
      if (event.data.size > 0) this.recordedChunks.push(event.data);
    };
    this.recorder.onstop = () => {
      const blob = new Blob(this.recordedChunks, { type: this.recorder?.mimeType || "audio/webm" });
      this.recordedChunks = [];
      if (blob.size > 1200) void this.sendHostedAudio(blob);
    };
    this.recorder.start();
  }

  private endRecording(): void {
    if (this.recorder?.state === "recording") this.recorder.stop();
  }

  private async sendHostedAudio(blob: Blob): Promise<void> {
    try {
      this.options.onStatus("Transcribing audio · hosted STT");
      const response = await fetch("/api/transcribe", {
        method: "POST",
        headers: { "Content-Type": blob.type || "audio/webm" },
        body: blob
      });
      const result = await response.json() as { text?: string; error?: string };
      if (!response.ok) throw new Error(result.error || "Transcription failed.");
      if (result.text?.trim()) this.options.onTranscript(result.text.trim());
    } catch (error) {
      this.options.onError(error instanceof Error ? error.message : "Hosted transcription failed.");
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.stream) {
      for (const track of this.stream.getAudioTracks()) track.enabled = !muted;
    }
    if (muted) {
      this.speechRecognition?.stop();
      this.endRecording();
      this.options.onInterim("");
    } else if (this.active && this.speechRecognition) {
      try {
        this.speechRecognition.start();
      } catch {
        // Recognition may already be restarting.
      }
    }
  }

  async stop(): Promise<void> {
    this.active = false;
    window.clearInterval(this.vadTimer);
    window.clearTimeout(this.finalTimer);
    this.speechRecognition?.abort();
    this.speechRecognition = null;
    this.endRecording();
    this.recorder = null;
    this.pendingTranscript = "";
    this.options.onInterim("");
    this.options.onActivity(false);
    if (this.stream) this.stream.getTracks().forEach((track) => track.stop());
    this.stream = null;
    if (this.context && this.context.state !== "closed") await this.context.close();
    this.context = null;
    this.analyser = null;
    this.timeData = null;
    this.speechActive = false;
    this.playbackActive = false;
  }
}
