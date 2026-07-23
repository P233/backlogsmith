import { describe, expect, test } from "bun:test";
import { AppStore } from "../../../../../src/bun/infrastructure/database";
import { ValidationService } from "../../../../../src/bun/modules/diagnostics";

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((innerResolve) => {
    resolve = innerResolve;
  });
  return { promise, resolve };
}

describe("ValidationService", () => {
  test("waits for an active validation before shutdown completes", async () => {
    const store = new AppStore(":memory:");
    const connection = deferred<{
      accountType: "chatgpt";
      planType: string;
      requiresOpenaiAuth: boolean;
      resetsAt: number;
      usedPercent: number;
    }>();
    let connectStarted!: () => void;
    const connectStartedPromise = new Promise<void>((resolve) => {
      connectStarted = resolve;
    });
    const service = new ValidationService(
      store,
      {
        connect: async () => {
          connectStarted();
          return await connection.promise;
        },
        stop: async () => undefined,
      },
      {
        probeProject: async () => {
          throw new Error("not used");
        },
        resolveCodex: async () => ({
          command: "fake-codex",
          source: "path",
          version: "codex-cli test",
          warning: null,
        }),
      },
    );
    let published = 0;
    service.setListener(() => {
      published += 1;
    });

    const validation = service.run({});
    await connectStartedPromise;
    expect(service.isActive()).toBe(true);
    const publishedBeforeShutdown = published;
    const shutdown = service.prepareForShutdown();
    expect(await Promise.race([
      shutdown.then(() => true),
      Bun.sleep(0).then(() => false),
    ])).toBe(false);

    connection.resolve({
      accountType: "chatgpt",
      planType: "test",
      requiresOpenaiAuth: true,
      resetsAt: 1234,
      usedPercent: 25,
    });
    await validation;
    await shutdown;

    expect(service.isActive()).toBe(false);
    expect(published).toBe(publishedBeforeShutdown);
    expect(() => service.run({})).toThrow("shutting down");
    store.close();
  });

  test("does not reconnect the App Server after shutdown begins", async () => {
    const store = new AppStore(":memory:");
    const resolution = deferred<{
      command: string;
      source: "path";
      version: string;
      warning: null;
    }>();
    let resolutionStarted!: () => void;
    const resolutionStartedPromise = new Promise<void>((resolve) => {
      resolutionStarted = resolve;
    });
    let connectCalls = 0;
    const service = new ValidationService(
      store,
      {
        connect: async () => {
          connectCalls += 1;
          throw new Error("connect should not run during shutdown");
        },
        stop: async () => undefined,
      },
      {
        probeProject: async () => {
          throw new Error("not used");
        },
        resolveCodex: async () => {
          resolutionStarted();
          return await resolution.promise;
        },
      },
    );

    const validation = service.run({});
    await resolutionStartedPromise;
    const shutdown = service.prepareForShutdown();
    resolution.resolve({
      command: "fake-codex",
      source: "path",
      version: "codex-cli test",
      warning: null,
    });
    await validation;
    await shutdown;

    expect(connectCalls).toBe(0);
    expect(service.getSnapshot().appServer.status).toBe("fail");
    store.close();
  });
});
