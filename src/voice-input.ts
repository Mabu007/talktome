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
  private timeData: Float32Array<ArrayBuffer> | null = null;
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
  private restartTimer = 0;
  private restartDelay = 300;
  private recognitionBlocked = false;
  private transcriptionController: AbortController | null = null;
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
    this.recognitionBlocked = false;
    this.restartDelay = 300;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone access requires HTTPS and a browser that supports getUserMedia.");
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1
      }
    });

    try {
      this.context = new AudioContext();
      if (this.context.state !== "running") await this.context.resume();
    } catch (error) {
      await this.stop();
      throw new Error(error instanceof Error
        ? "Could not initialise microphone audio: " + error.message
        : "Could not initialise microphone audio.");
    }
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
        await this.stop();
        throw new Error("Hosted speech recognition is not configured. Use Chrome or configure STT_BASE_URL, STT_API_KEY and STT_MODEL.");
      }
      if (typeof MediaRecorder === "undefined") {
        await this.stop();
        throw new Error("This browser does not support audio recording for hosted transcription.");
      }
      this.options.onStatus("Microphone ready · hosted speech recognition");
      return;
    }

    const speechWindow = window as SpeechRecognitionWindow;
    const SpeechConstructor = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!SpeechConstructor) {
      if (hostedEnabled && typeof MediaRecorder !== "undefined") {
        this.mode = "hosted";
        this.options.onStatus("Browser speech unavailable · using hosted speech recognition");
        return;
      }
      await this.stop();
      throw new Error("This browser does not support speech recognition. Use Chrome or configure hosted STT.");
    }

    const recognition = new SpeechConstructor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-ZA";
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => this.handleRecognitionResult(event);
    recognition.onerror = (event) => {
      const code = event.error || "unknown";
      if (code === "not-allowed" || code === "service-not-allowed" ||
          code === "audio-capture" || code === "language-not-supported") {
        this.recognitionBlocked = true;
        window.clearTimeout(this.restartTimer);
        if (hostedEnabled && typeof MediaRecorder !== "undefined" && code !== "audio-capture") {
          this.speechRecognition = null;
          this.mode = "hosted";
          this.options.onStatus("Browser speech unavailable · switching to hosted speech recognition");
          return;
        }
        this.options.onError("Speech recognition unavailable (" + code + "). Check microphone permission or use a supported browser.");
        return;
      }
      if (code !== "no-speech" && code !== "aborted") {
        this.options.onError("Speech recognition: " + code);
      }
    };
    recognition.onend = () => this.scheduleRecognitionRestart(recognition);
    this.speechRecognition = recognition;

    try {
      recognition.start();
      this.options.onStatus("Listening · browser speech recognition");
    } catch (error) {
      await this.stop();
      throw new Error(error instanceof Error ? error.message : "Could not start speech recognition.");
    }
  }

  setPlaybackActive(active: boolean): void {
    this.playbackActive = active;
  }

  private scheduleRecognitionRestart(recognition: SpeechRecognitionLike): void {
    window.clearTimeout(this.restartTimer);
    if (!this.active || this.muted || this.recognitionBlocked) return;
    const delay = this.restartDelay;
    this.restartDelay = Math.min(4000, Math.round(this.restartDelay * 1.7));
    this.restartTimer = window.setTimeout(() => {
      if (!this.active || this.muted || this.recognitionBlocked ||
          this.speechRecognition !== recognition) return;
      try {
        recognition.start();
        this.restartDelay = 300;
      } catch {
        this.scheduleRecognitionRestart(recognition);
      }
    }, delay);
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
      ? Math.max(0.009, this.noiseFloor * 2.1)
      : Math.max(0.014, this.noiseFloor * 3.0)) * echoGuard;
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
      // Do not upload a final partial recording after the user mutes or stops.
      if (blob.size > 1200 && this.active && !this.muted) void this.sendHostedAudio(blob);
    };
    this.recorder.start();
  }

  private endRecording(): void {
    if (this.recorder?.state === "recording") this.recorder.stop();
  }

  private async sendHostedAudio(blob: Blob): Promise<void> {
    this.transcriptionController?.abort();
    const controller = new AbortController();
    this.transcriptionController = controller;
    try {
      this.options.onStatus("Transcribing audio · hosted STT");
      const response = await fetch("/api/transcribe", {
        method: "POST",
        headers: { "Content-Type": blob.type || "audio/webm" },
        body: blob,
        signal: controller.signal
      });
      const result = await response.json() as { text?: string; error?: string };
      if (!response.ok) throw new Error(result.error || "Transcription failed.");
      if (this.active && !this.muted && result.text?.trim()) this.options.onTranscript(result.text.trim());
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        this.options.onError(error instanceof Error ? error.message : "Hosted transcription failed.");
      }
    } finally {
      if (this.transcriptionController === controller) this.transcriptionController = null;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.stream) {
      for (const track of this.stream.getAudioTracks()) track.enabled = !muted;
    }
    if (muted) {
      window.clearTimeout(this.restartTimer);
      this.speechActive = false;
      this.aboveThresholdAt = 0;
      this.belowThresholdAt = 0;
      this.speechRecognition?.stop();
      this.endRecording();
      this.transcriptionController?.abort();
      this.options.onInterim("");
      this.options.onActivity(false);
    } else if (this.active && this.speechRecognition && !this.recognitionBlocked) {
      try {
        this.speechRecognition.start();
      } catch {
        this.scheduleRecognitionRestart(this.speechRecognition);
      }
    }
  }

  async stop(): Promise<void> {
    this.active = false;
    window.clearInterval(this.vadTimer);
    window.clearTimeout(this.finalTimer);
    window.clearTimeout(this.restartTimer);
    this.transcriptionController?.abort();
    this.transcriptionController = null;
    this.speechRecognition?.abort();
    this.speechRecognition = null;
    this.endRecording();
    this.recorder = null;
    this.pendingTranscript = "";
    this.options.onInterim("");
    this.options.onActivity(false);
    this.aboveThresholdAt = 0;
    this.belowThresholdAt = 0;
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
