// Splits streamed text into speakable chunks, so speech can start on the first
// sentence while the rest is still being written. Same as server/src/sentences.ts.

const BOUNDARY = /[.!?…]+["'”’)\]]*\s+/g;

export class SentenceSplitter {
  private buffer = '';

  /** Chunks shorter than this are merged with the next sentence ("Hey! What's up?" stays together). */
  constructor(private readonly minLength = 20) {}

  push(text: string): string[] {
    this.buffer += text;
    const out: string[] = [];
    let cut = 0;
    BOUNDARY.lastIndex = 0;
    for (let m = BOUNDARY.exec(this.buffer); m; m = BOUNDARY.exec(this.buffer)) {
      const end = m.index + m[0].length;
      const sentence = this.buffer.slice(cut, end).trim();
      if (sentence.length >= this.minLength) {
        out.push(sentence);
        cut = end;
      }
    }
    this.buffer = this.buffer.slice(cut);
    return out;
  }

  /** Returns whatever is left once the stream ends. */
  flush(): string[] {
    const rest = this.buffer.trim();
    this.buffer = '';
    return rest ? [rest] : [];
  }
}
