/** Buffers streaming token deltas into natural speech-sized phrases. */
export class PhraseBuffer {
  private value = "";

  constructor(
    private readonly minChars = 32,
    private readonly maxChars = 180
  ) {}

  push(delta: string): string[] {
    this.value += delta;
    const ready: string[] = [];

    while (this.value.trim().length > 0) {
      const sentence = /[.!?]["')\]]?(?:\s+|$)/u.exec(this.value);
      if (sentence && sentence.index + sentence[0].length >= this.minChars) {
        const end = sentence.index + sentence[0].length;
        ready.push(this.value.slice(0, end).trim());
        this.value = this.value.slice(end);
        continue;
      }

      if (this.value.length >= this.maxChars) {
        const window = this.value.slice(0, this.maxChars + 1);
        const split = window.lastIndexOf(" ");
        const end = split >= this.minChars ? split : this.maxChars;
        ready.push(this.value.slice(0, end).trim());
        this.value = this.value.slice(end);
        continue;
      }
      break;
    }
    return ready.filter(Boolean);
  }

  flush(): string[] {
    const remainder = this.value.trim();
    this.value = "";
    return remainder ? [remainder] : [];
  }

  reset(): void {
    this.value = "";
  }
}
