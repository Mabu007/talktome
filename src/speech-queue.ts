/**
 * Serializes short TTS phrases while allowing the language model to continue
 * producing text. A single player consumes the queue, preserving phrase order
 * and preventing overlapping TTS requests on the same local model.
 */
export class SpeechPhraseQueue {
  private readonly pending: string[] = [];
  private pumping: Promise<void> | null = null;
  private accepting = true;
  private failure: unknown = null;

  constructor(private readonly play: (phrase: string) => Promise<void>) {}

  enqueue(phrase: string): void {
    const clean = phrase.trim();
    if (!clean) return;
    if (!this.accepting) throw new Error("The speech queue has already been finished.");

    this.pending.push(clean);
    this.startPump();
  }

  async finish(): Promise<void> {
    this.accepting = false;
    this.startPump();
    const activePump = this.pumping;
    if (activePump) await activePump;
    if (this.failure) throw this.failure;
  }

  cancel(): void {
    this.accepting = false;
    this.pending.length = 0;
  }

  private startPump(): void {
    if (this.pumping || this.failure) return;
    this.pumping = this.drain().finally(() => {
      this.pumping = null;
      if (this.pending.length > 0 && !this.failure) this.startPump();
    });
  }

  private async drain(): Promise<void> {
    while (this.pending.length > 0 && !this.failure) {
      const phrase = this.pending.shift();
      if (!phrase) continue;
      try {
        await this.play(phrase);
      } catch (error) {
        this.failure = error;
        this.pending.length = 0;
      }
    }
  }
}
