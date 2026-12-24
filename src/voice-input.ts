import type { AudioTranscriber as MediaPipeAudioTranscriber } from "@mediapipe/tasks-audio";
import type { SpeechToTextProvider, VoiceActivityDetector } from "./providers";
import { getVoiceActivityThreshold, VOICE_ACTIVITY_ONSET_MS, shouldAcceptVoiceTranscript, shouldProcessVoiceChunk } from "./voice-activity";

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

type InputMode = "mediapipe" | "browser" | "hosted";

type MediaPipeSegment = {
  transcript?: string;
  isFinal?: boolean;
  fromTimestampMs?: number;
  toTimestampMs?: number;
};

type MediaPipeResult = {
  segments?: MediaPipeSegment[];
  text?: string;
};

interface VoiceInputOptions {
  onTranscript: (text: string) => void;
  onInterim: (text: string) => void;
  onActivity: (active: boolean) => void;
  onStatus: (status: string) => void;
  onError: (message: string) => void;
}

const MEDIAPIPE_WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-audio@1.4.0/wasm";
const MOONSHINE_MODEL_URL =
  "https://huggingface.co/litert-community/moonshine-tiny/resolve/main/moonshine_tiny_5s_i8.litertlm";
const TRANSCRIPTION_CHUNK_MS = 200;
const SILENCE_FLUSH_MS = 320;
const LOCAL_MODEL_CACHE = "esirvibe-local-models-v1";

export class VoiceInputController implements SpeechToTextProvider, VoiceActivityDetector {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private timeData: Float32Array<ArrayBuffer> | null = null;
  private microphoneSource: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private silentOutput: GainNode | null = null;
  private speechRecognition: SpeechRecognitionLike | null = null;
  private transcriber: MediaPipeAudioTranscriber | null = null;
  private transcriberQueue: Promise<void> = Promise.resolve();
  private playbackPreRollChunk: Float32Array | null = null;
  private seenFinalSegments = new Set<string>();
  private active = false;
  private muted = false;
  private speechActive = false;
  private playbackActive = false;
  private speechStartedAt = 0;
  private playbackStartedAt = 0;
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
  private transcriptionFailureReported = false;

  constructor(private readonly options: VoiceInputOptions) {}

  /**
   * One-time first-run preparation. This downloads the STT weights and warms
   * the MediaPipe runtime cache without requesting microphone permission.
   */
  async prepare(onProgress: (progress: number) => void = () => undefined): Promise<void> {
    this.options.onStatus("Preparing MediaPipe speech runtime…");
    const { FilesetResolver } = await import("@mediapipe/tasks-audio");
    const fileset = await FilesetResolver.forAudioTasks(MEDIAPIPE_WASM_URL);
    await this.preloadRuntimeFiles(fileset);
    this.options.onStatus("Downloading Moonshine Tiny · 29.7 MB");
    await this.loadModelAsset(onProgress);
    this.options.onStatus("On-device speech recognition is ready");
  }

  private async preloadRuntimeFiles(fileset: unknown): Promise<void> {
    const runtime = fileset as { wasmLoaderPath?: string; wasmBinaryPath?: string };
    const paths = [runtime.wasmLoaderPath, runtime.wasmBinaryPath].filter(
      (path): path is string => typeof path === "string" && Boolean(path)
    );
    await Promise.all(paths.map(async (path) => {
      const response = await fetch(path, { cache: "force-cache" });
      if (!response.ok) throw new Error("MediaPipe runtime download failed (" + response.status + ").");
      await response.arrayBuffer();
    }));
  }

  private async loadModelAsset(onProgress: (progress: number) => void = () => undefined): Promise<Uint8Array> {
    let cache: Cache | null = null;
    if (typeof caches !== "undefined") {
      try {
        cache = await caches.open(LOCAL_MODEL_CACHE);
        const cached = await cache.match(MOONSHINE_MODEL_URL);
        if (cached) {
          onProgress(100);
          return new Uint8Array(await cached.arrayBuffer());
        }
      } catch {
        cache = null;
      }
    }

    const response = await fetch(MOONSHINE_MODEL_URL, { cache: "force-cache" });
    if (!response.ok) throw new Error("Moonshine model download failed (" + response.status + ").");
    const total = Number(response.headers.get("content-length")) || 0;
    let bytes: Uint8Array;

    if (response.body) {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let loaded = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;
        chunks.push(value);
        loaded += value.byteLength;
        if (total > 0) onProgress(Math.min(99, Math.round(loaded / total * 100)));
      }
      bytes = new Uint8Array(loaded);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
    } else {
      bytes = new Uint8Array(await response.arrayBuffer());
    }

    if (cache) {
      try {
        const headers = new Headers();
        headers.set("Content-Type", response.headers.get("content-type") || "application/octet-stream");
        const cacheBuffer = new ArrayBuffer(bytes.byteLength);
        new Uint8Array(cacheBuffer).set(bytes);
        await cache.put(MOONSHINE_MODEL_URL, new Response(cacheBuffer, { headers }));
      } catch {
        // Continue with the downloaded bytes even when persistent cache is unavailable.
      }
    }
    onProgress(100);
    return bytes;
  }

  async start(mode: InputMode, hostedEnabled: boolean): Promise<void> {
    if (this.active) return;
    this.mode = mode;
    this.hostedEnabled = hostedEnabled;
    this.recognitionBlocked = false;
    this.restartDelay = 300;
    this.transcriptionFailureReported = false;
    this.pendingTranscript = "";
    this.seenFinalSegments.clear();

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

    this.microphoneSource = this.context.createMediaStreamSource(this.stream);
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 512;
    this.microphoneSource.connect(this.analyser);
    this.timeData = new Float32Array(this.analyser.fftSize);
    this.active = true;
    this.muted = false;
    this.vadTimer = window.setInterval(() => this.sampleVad(), 45);

    if (mode === "hosted") {
      if (!hostedEnabled) {
        await this.stop();
        throw new Error("Hosted speech recognition is not configured.");
      }
      if (typeof MediaRecorder === "undefined") {
        await this.stop();
        throw new Error("This browser does not support audio recording for hosted transcription.");
      }
      this.options.onStatus("Microphone ready · hosted speech recognition");
      return;
    }

    if (mode === "mediapipe") {
      try {
        await this.startMediaPipe();
        return;
      } catch (error) {
        if (!this.active) throw error;
        this.options.onStatus("On-device speech unavailable · switching to browser recognition");
      }
    }

    try {
      this.startBrowserRecognition(hostedEnabled);
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  private async startMediaPipe(): Promise<void> {
    if (!this.context || !this.microphoneSource) throw new Error("Microphone audio is not ready.");
    if (!this.context.audioWorklet || typeof AudioWorkletNode === "undefined") {
      throw new Error("This browser does not support AudioWorklet.");
    }

    this.options.onStatus("Loading MediaPipe speech runtime…");
    const { AudioTranscriber, FilesetResolver } = await import("@mediapipe/tasks-audio");
    if (!this.active) return;

    const fileset = await FilesetResolver.forAudioTasks(MEDIAPIPE_WASM_URL);
    if (!this.active) return;

    this.options.onStatus("Preparing Moonshine Tiny…");
    const modelAssetBuffer = await this.loadModelAsset();
    if (!this.active) return;
    const transcriber = await AudioTranscriber.createFromOptions(fileset, {
      baseOptions: {
        modelAssetBuffer,
        delegate: "CPU"
      },
      sampleRateHz: this.context.sampleRate,
      enableInterimResults: true,
      modelArchitecture: "OMNI"
    });
    try {
      await transcriber.prewarm();
    } catch (error) {
      transcriber.close();
      throw error;
    }

    this.transcriber = transcriber;
    try {
      await this.connectMediaPipeCapture();
    } catch (error) {
      this.transcriber.close();
      this.transcriber = null;
      throw error;
    }
    this.mode = "mediapipe";
    this.options.onStatus("Listening · MediaPipe on-device speech recognition");
  }

  private async connectMediaPipeCapture(): Promise<void> {
    const context = this.context;
    const source = this.microphoneSource;
    if (!context || !source) throw new Error("Microphone audio is not ready.");

    const chunkSize = Math.max(3200, Math.round(context.sampleRate * TRANSCRIPTION_CHUNK_MS / 1000));
    const processorCode = [
      "class ESirVibePcmChunker extends AudioWorkletProcessor {",
      "  constructor(options) {",
      "    super();",
      "    this.chunkSize = options.processorOptions.chunkSize;",
      "    this.buffer = new Float32Array(this.chunkSize);",
      "    this.offset = 0;",
      "  }",
      "  process(inputs, outputs) {",
      "    const output = outputs[0];",
      "    if (output) for (const channel of output) channel.fill(0);",
      "    const input = inputs[0] && inputs[0][0];",
      "    if (!input) return true;",
      "    let inputOffset = 0;",
      "    while (inputOffset < input.length) {",
      "      const amount = Math.min(this.chunkSize - this.offset, input.length - inputOffset);",
      "      this.buffer.set(input.subarray(inputOffset, inputOffset + amount), this.offset);",
      "      this.offset += amount;",
      "      inputOffset += amount;",
      "      if (this.offset === this.chunkSize) {",
      "        const chunk = this.buffer;",
      "        this.port.postMessage(chunk, [chunk.buffer]);",
      "        this.buffer = new Float32Array(this.chunkSize);",
      "        this.offset = 0;",
      "      }",
      "    }",
      "    return true;",
      "  }",
      "}",
      "registerProcessor('esirvibe-pcm-chunker', ESirVibePcmChunker);"
    ].join("\n");

    const moduleUrl = URL.createObjectURL(new Blob([processorCode], { type: "text/javascript" }));
    try {
      await context.audioWorklet.addModule(moduleUrl);
    } finally {
      URL.revokeObjectURL(moduleUrl);
    }

    if (!this.active || !this.transcriber) return;

    const node = new AudioWorkletNode(context, "esirvibe-pcm-chunker", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      processorOptions: { chunkSize }
    });
    const silentOutput = context.createGain();
    silentOutput.gain.value = 0;
    node.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (!this.active || this.muted || !this.transcriber) return;
      if (!(event.data instanceof Float32Array) || event.data.length === 0) return;

      if (this.playbackActive && !this.speechActive) {
        // Keep one bounded pre-roll chunk. Do not feed assistant playback into
        // the stateful ASR stream unless VAD later confirms user speech.
        this.playbackPreRollChunk = event.data.slice();
        return;
      }

      this.flushPlaybackPreRoll();
      this.enqueueMediaPipeChunk(event.data);
    };

    source.connect(node);
    node.connect(silentOutput);
    silentOutput.connect(context.destination);
    this.workletNode = node;
    this.silentOutput = silentOutput;
  }

  private enqueueMediaPipeChunk(chunk: Float32Array): void {
    const transcriber = this.transcriber;
    if (!transcriber || !this.active || this.muted ||
        !shouldProcessVoiceChunk(this.playbackActive, this.speechActive)) return;

    this.transcriberQueue = this.transcriberQueue
      .then(async () => {
        if (!this.active || this.muted || this.transcriber !== transcriber ||
            !shouldProcessVoiceChunk(this.playbackActive, this.speechActive)) return;
        const result = await transcriber.transcribeStream(chunk);
        this.consumeMediaPipeResult(result as MediaPipeResult);
      })
      .catch((error: unknown) => {
        if (this.active && !this.transcriptionFailureReported) {
          this.transcriptionFailureReported = true;
          this.options.onError(error instanceof Error
            ? "MediaPipe transcription failed: " + error.message
            : "MediaPipe transcription failed.");
        }
      });
  }

  private consumeMediaPipeResult(result: MediaPipeResult): void {
    if (!this.active || this.muted ||
        !shouldAcceptVoiceTranscript(this.playbackActive, this.speechActive)) return;
    const segments = Array.isArray(result.segments) ? result.segments : [];
    let interim = "";

    for (const segment of segments) {
      const transcript = typeof segment.transcript === "string" ? segment.transcript.trim() : "";
      if (!transcript) continue;

      if (segment.isFinal) {
        const key = [
          Number(segment.fromTimestampMs) || 0,
          Number(segment.toTimestampMs) || 0,
          transcript
        ].join(":");
        if (!this.seenFinalSegments.has(key)) {
          this.seenFinalSegments.add(key);
          this.pendingTranscript += (this.pendingTranscript ? " " : "") + transcript;
        }
      } else {
        interim = transcript;
      }
    }

    this.options.onInterim([this.pendingTranscript, interim].filter(Boolean).join(" "));
    if (this.pendingTranscript && !this.speechActive && this.active && !this.muted) {
      this.scheduleMediaPipeFlush();
    }
  }

  private scheduleMediaPipeFlush(): void {
    window.clearTimeout(this.finalTimer);
    this.finalTimer = window.setTimeout(() => {
      void this.transcriberQueue.then(() => this.flushTranscript());
    }, SILENCE_FLUSH_MS);
  }

  private startBrowserRecognition(hostedEnabled: boolean): void {
    const speechWindow = window as SpeechRecognitionWindow;
    const SpeechConstructor = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!SpeechConstructor) {
      if (hostedEnabled && typeof MediaRecorder !== "undefined") {
        this.mode = "hosted";
        this.options.onStatus("Browser speech unavailable · using hosted speech recognition");
        return;
      }
      throw new Error("MediaPipe speech recognition could not start and this browser does not provide speech recognition. Check the microphone or try a supported Chromium browser.");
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
        this.options.onError("Speech recognition unavailable (" + code + "). Check microphone permission.");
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
      this.mode = "browser";
      this.options.onStatus("Listening · browser speech fallback");
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : "Could not start speech recognition.");
    }
  }

  get isPlaybackActive(): boolean {
    return this.playbackActive;
  }

  private flushPlaybackPreRoll(): void {
    const chunk = this.playbackPreRollChunk;
    this.playbackPreRollChunk = null;
    if (chunk && this.active && !this.muted &&
        shouldProcessVoiceChunk(this.playbackActive, this.speechActive)) {
      this.enqueueMediaPipeChunk(chunk);
    }
  }

  setPlaybackActive(active: boolean): void {
    if (this.playbackActive === active) return;
    this.playbackActive = active;

    if (active) {
      this.playbackStartedAt = performance.now();
      this.playbackPreRollChunk = null;
      window.clearTimeout(this.restartTimer);
      window.clearTimeout(this.finalTimer);
      this.pendingTranscript = "";
      this.options.onInterim("");

      // Keep the microphone stream and VAD alive so the user can interrupt.
      // Pause browser ASR because it otherwise transcribes the assistant's voice.
      if (this.mode === "browser" && this.speechRecognition && this.active && !this.muted) {
        try {
          this.speechRecognition.stop();
        } catch {
          // onend/restart handling will recover if the browser is mid-transition.
        }
      }
      return;
    }

    this.playbackStartedAt = 0;
    // If the user interrupted while playback was active, feed the saved
    // opening microphone chunk before the next normal chunk.
    this.flushPlaybackPreRoll();

    // Restart browser ASR after playback. The VAD remained active throughout.
    if (this.mode === "browser" && this.speechRecognition && this.active &&
        !this.muted && !this.recognitionBlocked) {
      this.restartDelay = 300;
      this.scheduleRecognitionRestart(this.speechRecognition);
    }
  }

  private scheduleRecognitionRestart(recognition: SpeechRecognitionLike): void {
    window.clearTimeout(this.restartTimer);
    if (!this.active || this.muted || this.playbackActive || this.recognitionBlocked) return;
    const delay = this.restartDelay;
    this.restartDelay = Math.min(4000, Math.round(this.restartDelay * 1.7));
    this.restartTimer = window.setTimeout(() => {
      if (!this.active || this.muted || this.playbackActive || this.recognitionBlocked ||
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
    if (!shouldAcceptVoiceTranscript(this.playbackActive, this.speechActive)) return;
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
      this.finalTimer = window.setTimeout(() => this.flushTranscript(), 520);
    }
  }

  private flushTranscript(): void {
    const text = this.pendingTranscript.trim();
    this.pendingTranscript = "";
    this.options.onInterim("");
    if (text && this.active && !this.muted &&
        shouldAcceptVoiceTranscript(this.playbackActive, this.speechActive)) {
      console.info("[esirvibe.voice]", JSON.stringify({
        event: "transcript_finalized",
        mode: this.mode,
        speechToTranscriptMs: this.speechStartedAt > 0
          ? Math.round(performance.now() - this.speechStartedAt)
          : null
      }));
      this.speechStartedAt = 0;
      this.options.onTranscript(text);
    }
  }

  private sampleVad(): void {
    if (!this.active || this.muted || !this.analyser || !this.timeData) return;
    this.analyser.getFloatTimeDomainData(this.timeData);
    let energy = 0;
    for (let index = 0; index < this.timeData.length; index += 1) {
      energy += this.timeData[index] * this.timeData[index];
    }
    const rms = Math.sqrt(energy / this.timeData.length);
    const threshold = getVoiceActivityThreshold(this.noiseFloor, this.speechActive, this.playbackActive);
    const onsetMs = VOICE_ACTIVITY_ONSET_MS;
    const now = performance.now();

    if (rms > threshold) {
      this.aboveThresholdAt = this.aboveThresholdAt || now;
      this.belowThresholdAt = 0;
      window.clearTimeout(this.finalTimer);
      if (!this.speechActive && now - this.aboveThresholdAt > onsetMs) this.beginSpeech();
    } else {
      this.aboveThresholdAt = 0;
      if (!this.speechActive && !this.playbackActive) this.noiseFloor = this.noiseFloor * 0.97 + rms * 0.03;
      if (this.speechActive) {
        this.belowThresholdAt = this.belowThresholdAt || now;
        if (now - this.belowThresholdAt > 620) this.endSpeech();
      }
    }
  }

  private beginSpeech(): void {
    this.speechActive = true;
    this.speechStartedAt = performance.now();
    if (this.playbackActive) {
      console.info("[esirvibe.voice]", JSON.stringify({
        event: "barge_in_detected",
        playbackToVADMs: this.playbackStartedAt > 0
          ? Math.round(this.speechStartedAt - this.playbackStartedAt)
          : null
      }));
    }
    this.options.onActivity(true);
    if (this.mode === "hosted" && this.hostedEnabled) this.beginRecording();
  }

  private endSpeech(): void {
    this.speechActive = false;
    this.belowThresholdAt = 0;
    this.options.onActivity(false);
    if (this.mode === "hosted" && this.hostedEnabled) this.endRecording();
    else if (this.mode === "mediapipe" && this.pendingTranscript) this.scheduleMediaPipeFlush();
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
      window.clearTimeout(this.finalTimer);
      this.speechActive = false;
      this.aboveThresholdAt = 0;
      this.belowThresholdAt = 0;
      this.pendingTranscript = "";
      this.speechRecognition?.stop();
      this.endRecording();
      this.transcriptionController?.abort();
      this.options.onInterim("");
      this.options.onActivity(false);
    } else if (this.active && this.speechRecognition && !this.playbackActive && !this.recognitionBlocked) {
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

    if (this.workletNode) this.workletNode.port.onmessage = null;
    this.workletNode?.disconnect();
    this.silentOutput?.disconnect();
    this.microphoneSource?.disconnect();
    this.workletNode = null;
    this.silentOutput = null;
    this.microphoneSource = null;

    await this.transcriberQueue.catch(() => undefined);
    if (this.transcriber) {
      try {
        await this.transcriber.finishStream();
      } catch { /* The stream may have ended before any audio was submitted. */ }
      this.transcriber.close();
      this.transcriber = null;
    }

    this.pendingTranscript = "";
    this.seenFinalSegments.clear();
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
    this.transcriberQueue = Promise.resolve();
  }
}
