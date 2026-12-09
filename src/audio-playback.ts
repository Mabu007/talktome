export class AudioPlaybackController {
  private readonly context = new AudioContext();
  private readonly analyser = this.context.createAnalyser();
  private readonly output = this.context.createGain();
  private readonly activeSources = new Set<AudioBufferSourceNode>();
  private readonly idleWaiters = new Set<() => void>();
  private nextStartTime = 0;
  private animationFrame = 0;
  private started = false;

  constructor(
    private readonly onLevel: (level: number) => void,
    private readonly onStart: () => void,
    private readonly onEnd: () => void
  ) {
    this.analyser.fftSize = 256;
    this.output.gain.value = 0.92;
    this.output.connect(this.analyser);
    this.analyser.connect(this.context.destination);
  }

  get isPlaying(): boolean {
    return this.activeSources.size > 0;
  }

  async unlock(): Promise<void> {
    if (this.context.state !== "running") await this.context.resume();
  }

  enqueue(samples: Float32Array, sampleRateHz: number): void {
    if (!samples.length || this.context.state === "closed") return;
    const buffer = this.context.createBuffer(1, samples.length, sampleRateHz);
    buffer.copyToChannel(new Float32Array(samples), 0);
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.output);
    this.activeSources.add(source);

    const startAt = Math.max(this.context.currentTime + 0.035, this.nextStartTime);
    source.onended = () => {
      // stop() clears the set before scheduled onended events are delivered.
      // Ignore those late events so cancellation cannot emit duplicate end states.
      if (!this.activeSources.delete(source)) return;
      if (this.activeSources.size === 0) {
        this.started = false;
        this.stopMeter();
        this.onLevel(0);
        this.onEnd();
        for (const resolve of this.idleWaiters) resolve();
        this.idleWaiters.clear();
      }
    };

    if (!this.started) {
      this.started = true;
      this.onStart();
      this.startMeter();
    }
    source.start(startAt);
    this.nextStartTime = startAt + buffer.duration;
  }

  waitForIdle(): Promise<void> {
    if (this.activeSources.size === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.add(resolve));
  }

  private startMeter(): void {
    if (this.animationFrame) return;
    const samples = new Float32Array(this.analyser.fftSize);
    const tick = () => {
      this.analyser.getFloatTimeDomainData(samples);
      let energy = 0;
      for (let index = 0; index < samples.length; index += 1) {
        energy += samples[index] * samples[index];
      }
      this.onLevel(Math.min(1, Math.sqrt(energy / samples.length) * 5.2));
      this.animationFrame = requestAnimationFrame(tick);
    };
    this.animationFrame = requestAnimationFrame(tick);
  }

  private stopMeter(): void {
    if (this.animationFrame) cancelAnimationFrame(this.animationFrame);
    this.animationFrame = 0;
  }

  stop(): void {
    for (const source of this.activeSources) {
      try {
        source.stop();
      } catch {
        // A scheduled source may have ended just before cancellation.
      }
    }
    this.activeSources.clear();
    this.nextStartTime = this.context.currentTime;
    this.started = false;
    this.stopMeter();
    this.onLevel(0);
    this.onEnd();
    for (const resolve of this.idleWaiters) resolve();
    this.idleWaiters.clear();
  }

  async close(): Promise<void> {
    this.stop();
    if (this.context.state !== "closed") await this.context.close();
  }
}
