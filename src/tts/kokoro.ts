import { FilesetResolver, TextToSpeech } from "@mediapipe/tasks-audio";
import type { VoiceInfo } from "../types";
import type { TextToSpeechProvider } from "../providers";
import type { AudioPlaybackController } from "../audio-playback";

const AUDIO_WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-audio@1.2.3/wasm";
const KOKORO_GPU_MODEL = "https://huggingface.co/litert-community/Kokoro-82M/resolve/main/kokoro_int8_gpu_fp16.litertlm";
const KOKORO_CPU_MODEL = "https://huggingface.co/litert-community/Kokoro-82M/resolve/main/kokoro_int8_fp16.litertlm";

export interface SpeechTurn {
  pushText(text: string): void;
  finish(): Promise<void>;
}

export class KokoroSpeechProvider implements TextToSpeechProvider {
  private task: TextToSpeech | null = null;
  private loading: Promise<void> | null = null;
  private voices: VoiceInfo[] = [];
  private activeVoice = "af_heart";
  private speakingRate = 1;
  private needsRecreate = false;

  constructor(private readonly playback: AudioPlaybackController) {}

  get availableVoices(): VoiceInfo[] {
    return this.voices;
  }

  get loaded(): boolean {
    return this.task !== null;
  }

  async load(onStatus: (message: string) => void = () => undefined): Promise<void> {
    if (this.task && !this.needsRecreate) return;
    if (this.task && this.needsRecreate) {
      this.task.cancel();
      this.task.close();
      this.task = null;
      this.voices = [];
      this.needsRecreate = false;
    }
    if (this.loading) return this.loading;

    this.loading = (async () => {
      onStatus("Loading local Kokoro · first download about 295 MB");
      const fileset = await FilesetResolver.forAudioTasks(AUDIO_WASM_URL);
      let loadedTask: TextToSpeech | null = null;

      if ("gpu" in navigator) {
        try {
          onStatus("Trying Kokoro with browser GPU acceleration");
          loadedTask = await TextToSpeech.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: KOKORO_GPU_MODEL, delegate: "GPU" },
            defaultVoiceId: this.activeVoice,
            speakingRate: this.speakingRate
          });
        } catch {
          onStatus("GPU delegate unavailable · switching to CPU model");
        }
      }

      if (!loadedTask) {
        onStatus("Loading CPU-compatible Kokoro model");
        loadedTask = await TextToSpeech.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: KOKORO_CPU_MODEL, delegate: "CPU" },
          defaultVoiceId: this.activeVoice,
          speakingRate: this.speakingRate
        });
      }

      this.task = loadedTask;
      const voiceList = await loadedTask.listVoices();
      this.voices = voiceList.map((voice) => ({
        voiceId: voice.voiceId,
        displayName: voice.displayName,
        locale: voice.locale
      }));
      onStatus("Local Kokoro ready");
    })();

    try {
      await this.loading;
    } finally {
      this.loading = null;
    }
  }

  setSpeakingRate(rate: number): void {
    this.speakingRate = Math.min(2, Math.max(0.7, rate));
    if (this.task) this.needsRecreate = true;
  }

  setVoice(voiceId: string): void {
    if (this.voices.some((voice) => voice.voiceId === voiceId)) this.activeVoice = voiceId;
  }

  async openTurn(): Promise<SpeechTurn> {
    await this.load();
    if (!this.task) throw new Error("Kokoro did not initialise.");
    const stream = await this.task.openStream("", { voiceId: this.activeVoice }, false);

    const pump = (async () => {
      try {
        for await (const chunk of stream) {
          this.playback.enqueue(chunk.samples, chunk.sampleRateHz);
        }
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
      }
    })();

    return {
      pushText: (text: string) => stream.pushText(text),
      finish: async () => {
        stream.finishInput();
        await pump;
      }
    };
  }

  cancel(): void {
    this.task?.cancel();
    this.playback.stop();
  }

  async unload(): Promise<void> {
    this.cancel();
    this.task?.close();
    this.task = null;
    this.voices = [];
    this.needsRecreate = false;
  }
}
