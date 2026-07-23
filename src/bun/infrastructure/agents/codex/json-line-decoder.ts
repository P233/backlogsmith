const DEFAULT_MAX_LINE_BYTES = 1024 * 1024;

export class JsonLineDecoder {
  private readonly decoder = new TextDecoder();
  private buffer = "";

  constructor(private readonly maxLineBytes = DEFAULT_MAX_LINE_BYTES) {}

  push(chunk: Uint8Array): unknown[] {
    this.buffer += this.decoder.decode(chunk, { stream: true });
    this.assertBufferSize();
    return this.drainCompleteLines();
  }

  finish(): unknown[] {
    this.buffer += this.decoder.decode();
    const values = this.drainCompleteLines();
    const trailing = this.buffer.trim();
    this.buffer = "";
    if (trailing.length > 0) {
      values.push(this.parseLine(trailing));
    }
    return values;
  }

  private drainCompleteLines(): unknown[] {
    const values: unknown[] = [];
    let newlineIndex = this.buffer.indexOf("\n");
    while (newlineIndex >= 0) {
      const line = this.buffer.slice(0, newlineIndex).trim();
      this.buffer = this.buffer.slice(newlineIndex + 1);
      if (line.length > 0) {
        values.push(this.parseLine(line));
      }
      newlineIndex = this.buffer.indexOf("\n");
    }
    this.assertBufferSize();
    return values;
  }

  private parseLine(line: string): unknown {
    try {
      return JSON.parse(line) as unknown;
    } catch (error) {
      throw new Error("App Server emitted invalid JSONL", { cause: error });
    }
  }

  private assertBufferSize(): void {
    if (new TextEncoder().encode(this.buffer).byteLength > this.maxLineBytes) {
      throw new Error(`App Server JSONL line exceeded ${this.maxLineBytes} bytes`);
    }
  }
}
