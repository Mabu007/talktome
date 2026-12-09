# Performance and cost notes

## Model footprint reference

| Component | Execution | Approximate size / footprint | V1 policy |
|---|---|---:|---|
| Kokoro-82M MediaPipe LiteRT-LM | Browser | About 295 MB model; published CPU working memory around 0.7–0.95 GB | Lazy-load; unload after 3 idle minutes |
| Parakeet TDT 0.6B v3 MediaPipe | Browser | About 615 MB model; published mobile peak RAM around 765–779 MB | Not auto-loaded |
| BlazeFace short-range | Browser | Small face-detection model | Load only when camera is enabled |
| RMS VAD | Browser | No model download | Runs only while microphone is active |
| LLM | Hosted provider | Depends on model and provider | Stream text; output capped at 420 tokens |
| Hosted STT | Hosted provider | Depends on provider and audio minutes | Off unless configured |

Model file size and runtime memory are different metrics. Actual usage varies with browser, delegate, thread count, GPU driver, caching and other open applications.

## Cost calculation

Local Kokoro, face detection and RMS VAD do not create a per-minute inference bill. They still consume local CPU, memory, electricity, download bandwidth and disk cache.

External costs may include:
- Hosted LLM input and output tokens.
- Optional hosted STT audio minutes.
- Node backend hosting and network egress.
- Optional LiveKit Cloud if a future version adopts it.

Use current provider prices and your actual usage. A monthly LLM estimate is: input tokens divided by one million, multiplied by input price per million, plus output tokens divided by one million, multiplied by output price per million.

Hosted STT estimate is hosted audio minutes multiplied by the provider's price per minute. Monthly total is LLM plus STT plus hosting plus any optional realtime infrastructure.

## Target-device benchmark checklist

Run on the actual Intel Celeron N4020, UHD 600 and 4 GB Linux PC.

1. Record baseline browser and OS memory before loading Kokoro.
2. Load the CPU Kokoro model and record download bytes, model load time, browser heap if exposed, OS RSS and swap.
3. Run ten one-minute conversations. Record first-audio latency and audible gaps between phrases.
4. Interrupt active speech ten times. Record user speech onset to audio-stop latency.
5. Enable camera and verify detector cadence is near 2 FPS. Compare CPU use with camera off.
6. Check memory after 15 minutes and after model unload.
7. Record backend RSS and heap from the /api/health endpoint.

Useful Linux checks: free -h, top, and ps -o pid,rss,pcpu,cmd -C chromium -C node. Chromium Task Manager opens with Shift+Esc.

## Measurement status

No target-device benchmark has been run from this repository integration environment. The model figures above are upstream model file or publisher measurements, not TalkToMe application measurements. Do not claim the app is confirmed to run smoothly on the target PC until the checklist is completed.
