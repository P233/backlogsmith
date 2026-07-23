import { describe, expect, test } from "bun:test";
import { AppStore } from "../../../../../src/bun/infrastructure/database";
import {
  ConsultationService,
  type ConsultationExecutor,
} from "../../../../../src/bun/modules/consultation";
import { ProjectRegistryService } from "../../../../../src/bun/modules/projects";
import { MAX_CONSULTATION_TURNS } from "../../../../../src/bun/infrastructure/database";
import type {
  ConsultationRecord,
  ConsultationResponse,
  DispatchRecord,
  ProjectRecord,
  WorktreeContext,
} from "../../../../../src/shared/contracts";

const repositoryId = "94bed121-3498-477e-bfa2-6842da2dd459";
const worktreeId = "ee81d076-8b94-48c1-87a7-ff1b49406799";
const consultationId = "d4978442-f4bd-43ad-8db2-69784a84990f";
const firstTurnId = "7d438930-604f-4bb5-949b-6d1e9f6d52c0";
const secondTurnId = "f25e4ba0-a24c-4693-8259-d0dc0f77ed4e";

const projectRecord: ProjectRecord = {
  repository: {
    id: repositoryId,
    name: "repo",
    commonDirectory: "/repo/.git",
    originUrl: null,
    createdAt: "2026-07-18T10:00:00.000Z",
    updatedAt: "2026-07-18T10:00:00.000Z",
  },
  worktrees: [{
    id: worktreeId,
    repositoryId,
    root: "/repo",
    gitDirectory: "/repo/.git",
    branch: "main",
    head: "abc123",
    dirty: false,
    state: "available",
    isMain: true,
    lastSeenAt: "2026-07-18T10:00:00.000Z",
  }],
};

const project: WorktreeContext = {
  repositoryId,
  worktreeId,
  root: "/repo",
  name: "repo",
  branch: "main",
  head: "abc123",
  dirty: false,
};

const firstResponse: ConsultationResponse = {
  answer: "Use the existing App Server thread model.",
  evidence: [{
    path: "src/bun/infrastructure/agents/codex/codex.ts",
    detail: "It owns thread lifecycle.",
  }],
  options: [],
  recommendation: "Keep consultation separate from dispatch.",
  openQuestions: [],
  proposedTasks: [],
};

const secondResponse: ConsultationResponse = {
  ...firstResponse,
  answer: "Resume the same thread for follow-up questions.",
};

function dispatch(status: DispatchRecord["status"] = "completed"): DispatchRecord {
  return {
    schemaVersion: 6,
    id: "48f60b2f-0535-49aa-805d-171e9863be27",
    providerId: "codex",
    repositoryId,
    baseWorktreeId: worktreeId,
    worktreeId,
    worktreePath: "/repo",
    branch: "main",
    planId: "afe5953a-9242-4670-a97f-0776d7689217",
    planTitle: "Plan",
    packageId: "package",
    packageLogicalId: "logical-package",
    packageTitle: "Package",
    repositoryHead: "abc123",
    items: [],
    revisionNumber: 1,
    revisionStartedAt: "2026-07-18T10:00:00.000Z",
    revisionContext: { kind: "implementation" },
    revisionFeedback: [],
    pendingFeedback: [],
    revisions: [],
    activity: [],
    threadId: "thread-package",
    threadPresentationRevision: null,
    turnId: null,
    model: "test-model",
    reasoningEffort: "medium",
    status,
    agentOutcome: status === "completed" ? "succeeded" : null,
    taskResults: [],
    problem: null,
    finalResponse: null,
    validation: [],
    risks: [],
    reviewRequired: true,
    review: null,
    error: null,
    mergeStatus: "unavailable",
    mergeDetail: "Awaiting review",
    mergePreparation: null,
    mergedAt: null,
    mergeCommit: null,
    transitions: [],
    createdAt: "2026-07-18T10:00:00.000Z",
    updatedAt: "2026-07-18T10:00:00.000Z",
  };
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await Bun.sleep(0);
}

function deferred<T>(): {
  promise: Promise<T>;
  reject: (reason: unknown) => void;
  resolve: (value: T) => void;
} {
  let reject!: (reason: unknown) => void;
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, reject, resolve };
}

function inactiveRegistry(store: AppStore): ProjectRegistryService {
  return new ProjectRegistryService(store, {
    inspect: async () => {
      throw new Error("Repository inspection is not used by this test");
    },
  });
}

function consultation(
  overrides: Partial<ConsultationRecord> = {},
): ConsultationRecord {
  return {
    schemaVersion: 1,
    id: consultationId,
    repositoryId,
    worktreeId,
    worktreePath: "/repo",
    repositoryHead: "abc123",
    repositoryDirty: false,
    contextFingerprint: "context",
    scope: { kind: "project" },
    title: "Repository consultation",
    threadId: "thread-consultation",
    model: "test-model",
    status: "completed",
    turns: [{
      id: firstTurnId,
      question: "Initial question",
      status: "completed",
      response: firstResponse,
      codexTurnId: "codex-turn-1",
      model: "test-model",
      error: null,
      createdAt: "2026-07-18T10:00:00.000Z",
      completedAt: "2026-07-18T10:01:00.000Z",
    }],
    createdAt: "2026-07-18T10:00:00.000Z",
    updatedAt: "2026-07-18T10:01:00.000Z",
    ...overrides,
  };
}

describe("ConsultationService", () => {
  test("persists a project consultation and continues the same thread", async () => {
    const store = new AppStore(":memory:");
    store.saveProject(projectRecord);
    const registry = new ProjectRegistryService(store, {
      inspect: async () => ({
        name: "repo",
        commonDirectory: "/repo/.git",
        originUrl: null,
        selectedRoot: "/repo",
        worktrees: [{
          root: "/repo",
          gitDirectory: "/repo/.git",
          branch: "main",
          head: "abc123",
          dirty: false,
          state: "available",
          isMain: true,
        }],
      }),
      now: () => new Date("2026-07-18T10:00:00.000Z"),
    });
    const calls: string[] = [];
    const executor: ConsultationExecutor = {
      providerId: "test-agent",
      start: async (_project, scope, question) => {
        calls.push(`start:${scope.kind}:${question}`);
        return {
          threadId: "thread-consultation",
          turnId: "codex-turn-1",
          model: "test-model",
          completion: Promise.resolve(firstResponse),
        };
      },
      followup: async (threadId, _project, scope, question) => {
        calls.push(`followup:${threadId}:${scope.kind}:${question}`);
        return {
          threadId,
          turnId: "codex-turn-2",
          model: "test-model",
          completion: Promise.resolve(secondResponse),
        };
      },
    };
    const ids = [consultationId, firstTurnId, secondTurnId];
    let currentTime = 0;
    const service = new ConsultationService(store, executor, registry, {
      collectContextFingerprint: async () => "context-fingerprint",
      createId: () => ids.shift() ?? "unexpected-id",
      now: () => new Date(Date.UTC(2026, 6, 18, 10, 0, currentTime++)),
    });
    const registered = { project: projectRecord, selected: project };

    await service.start(registered, {
      question: "How should exploration work?",
    });
    await settle();

    expect(store.getConsultation(consultationId)).toMatchObject({
      status: "completed",
      threadId: "thread-consultation",
      contextFingerprint: "context-fingerprint",
      scope: { kind: "project" },
      turns: [{
        id: firstTurnId,
        status: "completed",
        response: firstResponse,
      }],
    });

    await service.continue(registered, {
      consultationId,
      question: "How should follow-ups work?",
    });
    await settle();

    expect(calls).toEqual([
      "start:project:How should exploration work?",
      "followup:thread-consultation:project:How should follow-ups work?",
    ]);
    expect(store.getConsultation(consultationId)).toMatchObject({
      status: "completed",
      turns: [
        { id: firstTurnId, status: "completed" },
        {
          id: secondTurnId,
          status: "completed",
          response: secondResponse,
        },
      ],
    });
    store.close();
  });

  test("discusses a completed package in its existing Codex thread", async () => {
    const store = new AppStore(":memory:");
    store.saveProject(projectRecord);
    const packageDispatch = dispatch();
    packageDispatch.threadPresentationRevision = packageDispatch.revisionNumber;
    store.recordDispatch(packageDispatch);
    const registry = new ProjectRegistryService(store, {
      inspect: async () => ({
        name: "repo",
        commonDirectory: "/repo/.git",
        originUrl: null,
        selectedRoot: "/repo",
        worktrees: [{
          root: "/repo",
          gitDirectory: "/repo/.git",
          branch: "main",
          head: "abc123",
          dirty: true,
          state: "available",
          isMain: true,
        }],
      }),
    });
    let resumedThread = "";
    let guardedDispatchId = "";
    const service = new ConsultationService(store, {
      providerId: "test-agent",
      start: async () => {
        throw new Error("A package discussion must not start a detached thread");
      },
      followup: async (threadId) => {
        resumedThread = threadId;
        return {
          threadId,
          turnId: "codex-package-discussion",
          model: "test-model",
          completion: Promise.resolve(firstResponse),
        };
      },
    }, registry, {
      assertPackagePresentationIdle: (dispatchId) => {
        guardedDispatchId = dispatchId;
      },
      collectContextFingerprint: async () => "package-context",
      createId: (() => {
        const ids = [consultationId, firstTurnId];
        return () => ids.shift() ?? "unexpected-id";
      })(),
      now: () => new Date("2026-07-18T10:00:00.000Z"),
    });

    await service.start({ project: projectRecord, selected: project }, {
      question: "What gaps remain in this implementation?",
      dispatchId: packageDispatch.id,
    });
    await settle();

    expect(resumedThread).toBe("thread-package");
    expect(guardedDispatchId).toBe(packageDispatch.id);
    expect(store.getConsultation(consultationId)).toMatchObject({
      scope: {
        kind: "package",
        dispatchId: packageDispatch.id,
        packageTitle: packageDispatch.packageTitle,
      },
      status: "completed",
      threadId: "thread-package",
    });
    expect(store.getDispatch(packageDispatch.id)?.threadPresentationRevision).toBeNull();
    store.close();
  });

  test("serializes concurrent starts for the same package discussion", async () => {
    const store = new AppStore(":memory:");
    store.saveProject(projectRecord);
    const packageDispatch = dispatch();
    store.recordDispatch(packageDispatch);
    const registry = new ProjectRegistryService(store, {
      inspect: async () => ({
        name: "repo",
        commonDirectory: "/repo/.git",
        originUrl: null,
        selectedRoot: "/repo",
        worktrees: [{
          root: "/repo",
          gitDirectory: "/repo/.git",
          branch: "main",
          head: "abc123",
          dirty: false,
          state: "available",
          isMain: true,
        }],
      }),
    });
    const execution = deferred<{
      threadId: string;
      turnId: string;
      model: string;
      completion: Promise<ConsultationResponse>;
    }>();
    const followupStarted = deferred<void>();
    const service = new ConsultationService(store, {
      providerId: "test-agent",
      start: async () => {
        throw new Error("not used");
      },
      followup: async () => {
        followupStarted.resolve();
        return await execution.promise;
      },
    }, registry, {
      collectContextFingerprint: async () => "context",
      createId: (() => {
        const ids = [consultationId, firstTurnId];
        return () => ids.shift() ?? "unexpected-id";
      })(),
    });
    const registered = { project: projectRecord, selected: project };
    const first = service.start(registered, {
      dispatchId: packageDispatch.id,
      question: "First question",
    });
    await followupStarted.promise;
    expect(service.isPackageTurnActive(packageDispatch.id)).toBeTrue();
    expect(() => service.assertPackageMutationAllowed(packageDispatch.id)).toThrow(
      "active package discussion",
    );

    await expect(service.start(registered, {
      dispatchId: packageDispatch.id,
      question: "Concurrent question",
    })).rejects.toThrow("already starting");

    execution.resolve({
      threadId: "thread-package",
      turnId: "codex-turn",
      model: "test-model",
      completion: Promise.resolve(firstResponse),
    });
    await first;
    await settle();
    expect(service.isPackageTurnActive(packageDispatch.id)).toBeFalse();
    expect(store.getPackageConsultation(packageDispatch.id)?.turns).toHaveLength(1);
    store.close();
  });

  test("resumes a package discussion outside the visible history limit", async () => {
    const store = new AppStore(":memory:");
    store.saveProject(projectRecord);
    const packageDispatch = dispatch();
    store.recordDispatch(packageDispatch);
    store.recordConsultation(consultation({
      scope: {
        kind: "package",
        dispatchId: packageDispatch.id,
        packageTitle: packageDispatch.packageTitle,
      },
      threadId: packageDispatch.threadId,
      createdAt: "2026-07-18T09:00:00.000Z",
      updatedAt: "2026-07-18T09:01:00.000Z",
    }));
    for (let index = 1; index <= 50; index += 1) {
      store.recordConsultation(consultation({
        id: `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        threadId: `thread-${index}`,
        title: `Newer consultation ${index}`,
        createdAt: new Date(Date.UTC(2026, 6, 18, 10, index)).toISOString(),
        updatedAt: new Date(Date.UTC(2026, 6, 18, 10, index, 1)).toISOString(),
      }));
    }
    expect(
      store.listRepositoryConsultations(repositoryId)
        .some((record) => record.id === consultationId),
    ).toBeFalse();
    let followupCalls = 0;
    const service = new ConsultationService(store, {
      providerId: "test-agent",
      start: async () => {
        throw new Error("must resume the existing package discussion");
      },
      followup: async (threadId) => {
        followupCalls += 1;
        return {
          threadId,
          turnId: "codex-followup",
          model: "test-model",
          completion: Promise.resolve(secondResponse),
        };
      },
    }, new ProjectRegistryService(store, {
      inspect: async () => ({
        name: "repo",
        commonDirectory: "/repo/.git",
        originUrl: null,
        selectedRoot: "/repo",
        worktrees: [{
          root: "/repo",
          gitDirectory: "/repo/.git",
          branch: "main",
          head: "abc123",
          dirty: false,
          state: "available",
          isMain: true,
        }],
      }),
    }), {
      collectContextFingerprint: async () => "context",
      createId: () => secondTurnId,
      now: () => new Date("2026-07-18T12:00:00.000Z"),
    });

    await service.start(
      { project: projectRecord, selected: project },
      { dispatchId: packageDispatch.id, question: "Continue the old discussion" },
    );
    await settle();

    expect(followupCalls).toBe(1);
    expect(store.getPackageConsultation(packageDispatch.id)).toMatchObject({
      id: consultationId,
      turns: [{}, { id: secondTurnId, response: secondResponse }],
    });
    store.close();
  });

  test("rejects a follow-up before exceeding the persisted turn limit", async () => {
    const store = new AppStore(":memory:");
    store.saveProject(projectRecord);
    const baseTurn = consultation().turns[0]!;
    const turns = Array.from({ length: MAX_CONSULTATION_TURNS }, (_, index) => ({
      ...baseTurn,
      id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      question: `Question ${index + 1}`,
    }));
    store.recordConsultation(consultation({ turns }));
    let executorCalls = 0;
    const service = new ConsultationService(store, {
      providerId: "test-agent",
      start: async () => {
        executorCalls += 1;
        throw new Error("must not start");
      },
      followup: async () => {
        executorCalls += 1;
        throw new Error("must not continue");
      },
    }, inactiveRegistry(store), {
      collectContextFingerprint: async () => "context",
    });

    await expect(service.continue(
      { project: projectRecord, selected: project },
      { consultationId, question: "One question too many" },
    )).rejects.toThrow(`at most ${MAX_CONSULTATION_TURNS} turns`);
    expect(executorCalls).toBe(0);
    expect(store.getConsultation(consultationId)?.turns).toHaveLength(
      MAX_CONSULTATION_TURNS,
    );
    store.close();
  });

  test("rechecks package activity after collecting repository context", async () => {
    const store = new AppStore(":memory:");
    store.saveProject(projectRecord);
    const packageDispatch = dispatch();
    store.recordDispatch(packageDispatch);
    const fingerprint = deferred<string>();
    let executorCalls = 0;
    const service = new ConsultationService(store, {
      providerId: "test-agent",
      start: async () => {
        executorCalls += 1;
        throw new Error("must not start");
      },
      followup: async () => {
        executorCalls += 1;
        throw new Error("must not continue");
      },
    }, new ProjectRegistryService(store, {
      inspect: async () => ({
        name: "repo",
        commonDirectory: "/repo/.git",
        originUrl: null,
        selectedRoot: "/repo",
        worktrees: [{
          root: "/repo",
          gitDirectory: "/repo/.git",
          branch: "main",
          head: "abc123",
          dirty: false,
          state: "available",
          isMain: true,
        }],
      }),
    }), {
      collectContextFingerprint: async () => await fingerprint.promise,
    });
    const starting = service.start(
      { project: projectRecord, selected: project },
      { dispatchId: packageDispatch.id, question: "Can this change safely?" },
    );
    await settle();
    store.updateDispatch({ ...packageDispatch, status: "starting" });
    fingerprint.resolve("context");

    await expect(starting).rejects.toThrow("active package turn");
    expect(executorCalls).toBe(0);
    expect(store.getPackageConsultation(packageDispatch.id)).toBeNull();
    store.close();
  });

  test("rolls back cancellation intent when the interrupt request fails", async () => {
    const store = new AppStore(":memory:");
    store.saveProject(projectRecord);
    const completion = deferred<ConsultationResponse>();
    const service = new ConsultationService(store, {
      providerId: "test-agent",
      start: async () => ({
        threadId: "thread-consultation",
        turnId: "codex-turn",
        model: "test-model",
        completion: completion.promise,
      }),
      followup: async () => {
        throw new Error("not used");
      },
      cancel: async () => {
        throw new Error("interrupt failed");
      },
    }, inactiveRegistry(store), {
      collectContextFingerprint: async () => "context",
      createId: (() => {
        const ids = [consultationId, firstTurnId];
        return () => ids.shift() ?? "unexpected-id";
      })(),
    });
    const registered = { project: projectRecord, selected: project };
    await service.start(registered, { question: "Inspect this repository" });

    await expect(service.cancel(registered, { consultationId })).rejects.toThrow(
      "interrupt failed",
    );
    completion.reject(new Error("model failed"));
    await settle();
    expect(store.getConsultation(consultationId)?.status).toBe("failed");
    store.close();
  });

  test("preserves cancellation intent across duplicate stop requests", async () => {
    const store = new AppStore(":memory:");
    store.saveProject(projectRecord);
    const completion = deferred<ConsultationResponse>();
    const interrupt = deferred<void>();
    const interruptStarted = deferred<void>();
    let interruptCalls = 0;
    const service = new ConsultationService(store, {
      providerId: "test-agent",
      start: async () => ({
        threadId: "thread-consultation",
        turnId: "codex-turn",
        model: "test-model",
        completion: completion.promise,
      }),
      followup: async () => {
        throw new Error("not used");
      },
      cancel: async () => {
        interruptCalls += 1;
        interruptStarted.resolve();
        await interrupt.promise;
      },
    }, inactiveRegistry(store), {
      collectContextFingerprint: async () => "context",
      createId: (() => {
        const ids = [consultationId, firstTurnId];
        return () => ids.shift() ?? "unexpected-id";
      })(),
    });
    const registered = { project: projectRecord, selected: project };
    await service.start(registered, { question: "Inspect this repository" });

    const stopping = service.cancel(registered, { consultationId });
    await interruptStarted.promise;
    await expect(service.cancel(registered, { consultationId })).rejects.toThrow(
      "already being stopped",
    );
    interrupt.resolve();
    await stopping;
    await expect(service.cancel(registered, { consultationId })).rejects.toThrow(
      "already being stopped",
    );
    completion.reject(new Error("turn interrupted"));
    await settle();

    expect(interruptCalls).toBe(1);
    expect(store.getConsultation(consultationId)?.status).toBe("interrupted");
    store.close();
  });

  test("keeps a successful late response interrupted after cancellation", async () => {
    const store = new AppStore(":memory:");
    store.saveProject(projectRecord);
    const completion = deferred<ConsultationResponse>();
    const service = new ConsultationService(store, {
      providerId: "test-agent",
      start: async () => ({
        threadId: "thread-consultation",
        turnId: "codex-turn",
        model: "test-model",
        completion: completion.promise,
      }),
      followup: async () => {
        throw new Error("not used");
      },
      cancel: async () => undefined,
    }, inactiveRegistry(store), {
      collectContextFingerprint: async () => "context",
      createId: (() => {
        const ids = [consultationId, firstTurnId];
        return () => ids.shift() ?? "unexpected-id";
      })(),
    });
    const registered = { project: projectRecord, selected: project };
    await service.start(registered, { question: "Inspect this repository" });

    await service.cancel(registered, { consultationId });
    completion.resolve(firstResponse);
    await settle();

    expect(store.getConsultation(consultationId)).toMatchObject({
      status: "interrupted",
      turns: [{
        status: "interrupted",
        response: null,
      }],
    });
    store.close();
  });

  test("stops the App Server before waiting for active observers", async () => {
    const store = new AppStore(":memory:");
    store.saveProject(projectRecord);
    const completion = deferred<ConsultationResponse>();
    const service = new ConsultationService(store, {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-consultation",
        turnId: "codex-turn",
        model: "test-model",
        completion: completion.promise,
      }),
      followup: async () => {
        throw new Error("not used");
      },
      cancel: async () => undefined,
    }, inactiveRegistry(store), {
      collectContextFingerprint: async () => "context",
      createId: (() => {
        const ids = [consultationId, firstTurnId];
        return () => ids.shift() ?? "unexpected-id";
      })(),
    });
    await service.start(
      { project: projectRecord, selected: project },
      { question: "Inspect during shutdown" },
    );
    let stopped = false;

    await service.prepareForShutdown(async () => {
      stopped = true;
      completion.reject(new Error("App Server stopped"));
    });

    expect(stopped).toBeTrue();
    expect(store.getConsultation(consultationId)?.status).toBe("interrupted");
    store.close();
  });

  test("waits for consultation startup before closing the App Server", async () => {
    const store = new AppStore(":memory:");
    store.saveProject(projectRecord);
    const registry = inactiveRegistry(store);
    let resolveFingerprint: (value: string) => void = () => {
      throw new Error("Fingerprint resolver was not initialized");
    };
    const fingerprint = new Promise<string>((resolve) => {
      resolveFingerprint = resolve;
    });
    let stopped = false;
    const service = new ConsultationService(store, {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("The agent must not start during shutdown");
      },
      followup: async () => {
        throw new Error("not used");
      },
    }, registry, {
      collectContextFingerprint: async () => await fingerprint,
    });

    const starting = service.start(
      { project: projectRecord, selected: project },
      { question: "Explore while the app is closing." },
    );
    await Promise.resolve();
    const closing = service.prepareForShutdown(async () => {
      stopped = true;
    });
    expect(stopped).toBeFalse();
    resolveFingerprint("context");

    await expect(starting).rejects.toThrow("BacklogSmith is shutting down");
    await closing;
    expect(stopped).toBeTrue();
    expect(store.listRepositoryConsultations(repositoryId)).toEqual([]);
    store.close();
  });
});
