import { FaceDetector, FilesetResolver } from "@mediapipe/tasks-vision";
import type { FacePresenceProvider } from "./providers";

const VISION_WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm";
const FACE_MODEL_URL = "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite";
const LOCAL_MODEL_CACHE = "esirvibe-local-models-v1";

async function loadFaceModel(onProgress: (progress: number) => void = () => undefined): Promise<Uint8Array> {
  let cache: Cache | null = null;
  if (typeof caches !== "undefined") {
    try {
      cache = await caches.open(LOCAL_MODEL_CACHE);
      const cached = await cache.match(FACE_MODEL_URL);
      if (cached) {
        onProgress(100);
        return new Uint8Array(await cached.arrayBuffer());
      }
    } catch {
      cache = null;
    }
  }

  const response = await fetch(FACE_MODEL_URL, { cache: "force-cache" });
  if (!response.ok) throw new Error("Face detection model download failed (" + response.status + ").");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (cache) {
    try {
      const headers = new Headers();
      headers.set("Content-Type", response.headers.get("content-type") || "application/octet-stream");
      const cacheBuffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(cacheBuffer).set(bytes);
      await cache.put(FACE_MODEL_URL, new Response(cacheBuffer, { headers }));
    } catch {
      // The model is still usable for this session if persistent caching is unavailable.
    }
  }
  onProgress(100);
  return bytes;
}

export class CameraPresenceProvider implements FacePresenceProvider {
  private stream: MediaStream | null = null;
  private detector: FaceDetector | null = null;
  private timer = 0;
  private lastFaceCount = -1;
  private running = false;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly onPresence: (faceCount: number) => void,
    private readonly onStatus: (message: string) => void
  ) {}

  static async prepareAssets(onProgress: (progress: number) => void = () => undefined): Promise<void> {
    const files = await FilesetResolver.forVisionTasks(VISION_WASM_URL);
    const runtime = files as unknown as { wasmLoaderPath?: string; wasmBinaryPath?: string };
    const paths = [runtime.wasmLoaderPath, runtime.wasmBinaryPath].filter(
      (path): path is string => typeof path === "string" && Boolean(path)
    );
    await Promise.all(paths.map(async (path) => {
      const response = await fetch(path, { cache: "force-cache" });
      if (!response.ok) throw new Error("MediaPipe vision runtime download failed (" + response.status + ").");
      await response.arrayBuffer();
    }));
    await loadFaceModel(onProgress);
  }

  async start(): Promise<void> {
    if (this.running) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera access is unavailable in this browser.");

    try {
      this.onStatus("Requesting camera permission");
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      });
      this.video.srcObject = this.stream;
      await this.video.play();

      this.onStatus("Loading face detector");
      const files = await FilesetResolver.forVisionTasks(VISION_WASM_URL);
      const modelAssetBuffer = await loadFaceModel();
      this.detector = await FaceDetector.createFromOptions(files, {
        baseOptions: { modelAssetBuffer, delegate: "CPU" },
        runningMode: "VIDEO",
        minDetectionConfidence: 0.55
      });

      this.running = true;
      this.lastFaceCount = -1;
      this.onStatus("Camera on · detection runs twice per second");
      this.detectLoop();
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  private detectLoop(): void {
    if (!this.running || !this.detector) return;
    if (this.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      try {
        const result = this.detector.detectForVideo(this.video, performance.now());
        const count = result.detections.length;
        if (count !== this.lastFaceCount) {
          this.lastFaceCount = count;
          this.onPresence(count);
        }
      } catch (error) {
        this.onStatus(error instanceof Error ? error.message : "Face detection failed.");
      }
    }
    this.timer = window.setTimeout(() => this.detectLoop(), 500);
  }

  async stop(): Promise<void> {
    this.running = false;
    window.clearTimeout(this.timer);
    this.detector?.close();
    this.detector = null;
    if (this.stream) this.stream.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.pause();
    this.video.srcObject = null;
    this.lastFaceCount = -1;
    this.onPresence(-1);
    this.onStatus("Camera off · no video is stored");
  }
}
