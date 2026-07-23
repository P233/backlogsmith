import { JsonLineDecoder } from "./json-line-decoder";

type JsonRpcId = number;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

interface JsonRpcResponse {
  id: JsonRpcId;
  result?: unknown;
  error?: {
    code?: number;
    message?: string;
    data?: unknown;
  };
}

interface JsonRpcRequest {
  id?: JsonRpcId;
  method: string;
  params?: unknown;
}

export interface JsonRpcProcessOptions {
  command: string[];
  requestTimeoutMs?: number;
  onNotification?: (method: string, params: unknown) => void;
}

export class JsonRpcRequestTimeoutError extends Error {
  constructor(readonly method: string) {
    super(`App Server request timed out: ${method}`);
    this.name = "JsonRpcRequestTimeoutError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function toResponse(value: unknown): JsonRpcResponse | null {
  if (!isRecord(value) || typeof value.id !== "number" || "method" in value) {
    return null;
  }
  return value as unknown as JsonRpcResponse;
}

function toRequest(value: unknown): JsonRpcRequest | null {
  if (!isRecord(value) || typeof value.method !== "string") {
    return null;
  }
  return value as unknown as JsonRpcRequest;
}

function formatRpcError(error: JsonRpcResponse["error"]): string {
  if (!error) {
    return "Unknown App Server error";
  }
  const code = typeof error.code === "number" ? ` (${error.code})` : "";
  return `${error.message ?? "App Server request failed"}${code}`;
}

export class JsonRpcProcess {
  private child: Bun.Subprocess<"pipe", "pipe", "pipe"> | null = null;
  private readonly pending = new Map<JsonRpcId, PendingRequest>();
  private readonly requestTimeoutMs: number;
  private nextId = 0;
  private stderr = "";

  constructor(private readonly options: JsonRpcProcessOptions) {
    this.requestTimeoutMs = options.requestTimeoutMs ?? 10_000;
  }

  async start(): Promise<void> {
    if (this.child) {
      return;
    }

    const child = Bun.spawn({
      cmd: this.options.command,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: process.env,
    });
    this.child = child;
    void this.pumpStdout(child.stdout);
    void this.pumpStderr(child.stderr);
    void child.exited.then((exitCode) => this.handleExit(exitCode));
  }

  async request<T>(
    method: string,
    params: unknown,
    timeoutMs = this.requestTimeoutMs,
  ): Promise<T> {
    const id = this.nextId++;
    const response = new Promise<unknown>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new JsonRpcRequestTimeoutError(method));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timeout });
    });

    try {
      this.write({ id, method, params });
    } catch (error) {
      const pending = this.pending.get(id);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pending.delete(id);
      }
      throw error;
    }
    return (await response) as T;
  }

  notify(method: string, params: unknown): void {
    this.write({ method, params });
  }

  async stop(): Promise<void> {
    const child = this.child;
    if (!child) {
      return;
    }
    this.child = null;
    child.kill();
    await child.exited;
  }

  getStderr(): string {
    return this.stderr.trim();
  }

  private write(message: unknown): void {
    const child = this.child;
    if (!child) {
      throw new Error("App Server process is not running");
    }
    child.stdin.write(`${JSON.stringify(message)}\n`);
    child.stdin.flush();
  }

  private async pumpStdout(stream: ReadableStream<Uint8Array>): Promise<void> {
    const decoder = new JsonLineDecoder();
    const reader = stream.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }
        for (const message of decoder.push(value)) {
          this.handleMessage(message);
        }
      }
      for (const message of decoder.finish()) {
        this.handleMessage(message);
      }
    } catch (error) {
      this.rejectPending(new Error("Failed to read App Server output", { cause: error }));
    } finally {
      reader.releaseLock();
    }
  }

  private async pumpStderr(stream: ReadableStream<Uint8Array>): Promise<void> {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }
        this.stderr = `${this.stderr}${decoder.decode(value, { stream: true })}`.slice(
          -4_000,
        );
      }
      this.stderr = `${this.stderr}${decoder.decode()}`.slice(-4_000);
    } finally {
      reader.releaseLock();
    }
  }

  private handleMessage(value: unknown): void {
    const response = toResponse(value);
    if (response) {
      const pending = this.pending.get(response.id);
      if (!pending) {
        return;
      }
      clearTimeout(pending.timeout);
      this.pending.delete(response.id);
      if (response.error) {
        pending.reject(new Error(formatRpcError(response.error)));
      } else {
        pending.resolve(response.result);
      }
      return;
    }

    const request = toRequest(value);
    if (!request) {
      return;
    }
    if (request.id !== undefined) {
      this.write({
        id: request.id,
        error: { code: -32601, message: "BacklogSmith does not handle this server request" },
      });
      return;
    }
    this.options.onNotification?.(request.method, request.params);
  }

  private handleExit(exitCode: number): void {
    if (this.child?.exitCode === exitCode) {
      this.child = null;
    }
    const detail = this.stderr.trim();
    const suffix = detail ? `: ${detail}` : "";
    this.rejectPending(new Error(`App Server exited with code ${exitCode}${suffix}`));
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(error);
    }
    this.pending.clear();
  }
}
