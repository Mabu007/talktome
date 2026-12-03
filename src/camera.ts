import { FaceDetector, FilesetResolver } from "@mediapipe/tasks-vision";
import type { FacePresenceProvider } from "./providers";

const VISION_WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm";
const FACE_MODEL_URL = "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite";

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
      this.detector = await FaceDetector.createFromOptions(files, {
        baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate: "CPU" },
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
