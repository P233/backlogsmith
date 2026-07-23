import { describe, expect, test } from "bun:test";
import type {
  ApplicationSnapshot,
  ValidationSnapshot,
} from "../../../shared/contracts";
import { startApplicationLifecycle } from "../application-lifecycle";

const application = {} as ApplicationSnapshot;
const validation = {} as ValidationSnapshot;

async function flushAsyncWork(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("application lifecycle", () => {
  test("subscribes, loads initial state, refreshes projects, and cleans up", async () => {
    const events: string[] = [];
    const listeners: {
      application?: (snapshot: ApplicationSnapshot) => void;
      validation?: (snapshot: ValidationSnapshot) => void;
    } = {};

    const cleanup = startApplicationLifecycle({
      api: {
        getApplicationState: async () => {
          events.push("get-application");
          return application;
        },
        getStatus: async () => {
          events.push("get-validation");
          return validation;
        },
        subscribeApplication: (listener) => {
          events.push("subscribe-application");
          listeners.application = listener;
          return () => events.push("unsubscribe-application");
        },
        subscribeValidation: (listener) => {
          events.push("subscribe-validation");
          listeners.validation = listener;
          return () => events.push("unsubscribe-validation");
        },
      },
      loadInitialState: true,
      refreshProjects: async () => {
        events.push("refresh-projects");
      },
      setApplication: (snapshot) => {
        expect(snapshot).toBe(application);
        events.push("set-application");
      },
      setError: (message) => {
        events.push(`error:${message}`);
      },
      setValidation: (snapshot) => {
        expect(snapshot).toBe(validation);
        events.push("set-validation");
      },
    });

    expect(events).toEqual([
      "subscribe-validation",
      "subscribe-application",
      "get-validation",
      "get-application",
    ]);
    await flushAsyncWork();
    expect(events).toEqual([
      "subscribe-validation",
      "subscribe-application",
      "get-validation",
      "get-application",
      "set-validation",
      "set-application",
      "refresh-projects",
    ]);

    listeners.validation?.(validation);
    listeners.application?.(application);
    cleanup();
    expect(events.slice(-4)).toEqual([
      "set-validation",
      "set-application",
      "unsubscribe-validation",
      "unsubscribe-application",
    ]);
  });

  test("resubscribes without repeating initial requests", () => {
    let subscriptions = 0;
    let initialRequests = 0;
    const cleanup = startApplicationLifecycle({
      api: {
        getApplicationState: async () => {
          initialRequests += 1;
          return application;
        },
        getStatus: async () => {
          initialRequests += 1;
          return validation;
        },
        subscribeApplication: () => {
          subscriptions += 1;
          return () => undefined;
        },
        subscribeValidation: () => {
          subscriptions += 1;
          return () => undefined;
        },
      },
      loadInitialState: false,
      refreshProjects: async () => undefined,
      setApplication: () => undefined,
      setError: () => undefined,
      setValidation: () => undefined,
    });

    expect(subscriptions).toBe(2);
    expect(initialRequests).toBe(0);
    cleanup();
  });

  test("reports validation and application loading failures independently", async () => {
    const errors: Array<string | null> = [];
    startApplicationLifecycle({
      api: {
        getApplicationState: async () => {
          throw new Error("application unavailable");
        },
        getStatus: async () => {
          throw new Error("validation unavailable");
        },
        subscribeApplication: () => () => undefined,
        subscribeValidation: () => () => undefined,
      },
      loadInitialState: true,
      refreshProjects: async () => undefined,
      setApplication: () => undefined,
      setError: (message) => errors.push(message),
      setValidation: () => undefined,
    });

    await flushAsyncWork();
    expect(errors).toEqual([
      "validation unavailable",
      "application unavailable",
    ]);
  });
});
