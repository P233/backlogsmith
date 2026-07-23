import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppStore } from "../../../../../src/bun/infrastructure/database";
import type {
  ConsultationRecord,
  DispatchRecord,
  ProjectRecord,
  TaskItem,
  ValidationSnapshot,
} from "../../../../../src/shared/contracts";

const repositoryId = "94bed121-3498-477e-bfa2-6842da2dd459";
const worktreeId = "ee81d076-8b94-48c1-87a7-ff1b49406799";

function validationSnapshot(): ValidationSnapshot {
  const check = { status: "pass" as const, title: "Check", detail: "Passed" };
  return {
    overall: "pass",
    checkedAt: "2026-07-15T12:00:00.000Z",
    runtime: { platform: "test", architecture: "test", bunVersion: "test" },
    database: { ...check, title: "SQLite" },
    project: { ...check, title: "Project" },
    codexCli: { ...check, title: "Codex CLI" },
    appServer: { ...check, title: "App Server" },
  };
}

function project(): ProjectRecord {
  return {
    repository: {
      id: repositoryId,
      name: "repo",
      commonDirectory: "/repo/.git",
      originUrl: null,
      createdAt: "2026-07-15T11:00:00.000Z",
      updatedAt: "2026-07-15T11:00:00.000Z",
    },
    worktrees: [
      {
        id: worktreeId,
        repositoryId,
        root: "/repo",
        gitDirectory: "/repo/.git",
        branch: "main",
        head: "abc123",
        dirty: false,
        state: "available",
        isMain: true,
        lastSeenAt: "2026-07-15T11:00:00.000Z",
      },
    ],
  };
}

function task(overrides: Partial<TaskItem> = {}): TaskItem {
  return {
    id: "79d4df1f-8e76-43ce-86dd-0ee1526ee935",
    repositoryId,
    content: "Keep the raw task.\n\nUnordered notes",
    status: "inbox",
    createdAt: "2026-07-15T12:00:00.000Z",
    updatedAt: "2026-07-15T12:00:00.000Z",
    ...overrides,
  };
}

describe("AppStore", () => {
  test("migrates, records and restores a validation run", () => {
    const store = new AppStore(":memory:");
    store.healthCheck();
    const expected = validationSnapshot();
    expect(store.recordValidation(expected)).toBe(1);
    expect(store.latestValidation()).toEqual(expected);
    store.close();
  });

  test("keeps repository-scoped task history ordered by submission", () => {
    const store = new AppStore(":memory:");
    store.saveProject(project());
    const first = task();
    const second = task({
      id: "14e97740-dfd3-44ad-8a21-4f518af5b9b0",
      content: "Keep the second raw task.",
      createdAt: "2026-07-15T13:00:00.000Z",
      updatedAt: "2026-07-15T13:00:00.000Z",
    });
    store.createTask(first, "/repo");
    store.createTask(second, "/repo");

    expect(store.listTasks(repositoryId)).toEqual([second, first]);
    expect(
      store.completeTask(
        second.id,
        "23d50ed5-c0bd-4245-9b6f-e3658d6290db",
        "2026-07-15T14:00:00.000Z",
      ),
    ).toBeFalse();
    expect(
      store.completeTask(
        second.id,
        repositoryId,
        "2026-07-15T14:00:00.000Z",
      ),
    ).toBeTrue();
    expect(store.listTasks(repositoryId).map(({ id, status }) => ({ id, status }))).toEqual([
      { id: second.id, status: "done" },
      { id: first.id, status: "inbox" },
    ]);
    store.close();
  });

  test("edits, restatuses, and deletes tasks scoped to the owning repository", () => {
    const store = new AppStore(":memory:");
    store.saveProject(project());
    const first = task();
    const second = task({
      id: "14e97740-dfd3-44ad-8a21-4f518af5b9b0",
      content: "Second raw task.",
      createdAt: "2026-07-15T13:00:00.000Z",
      updatedAt: "2026-07-15T13:00:00.000Z",
    });
    store.createTask(first, "/repo");
    store.createTask(second, "/repo");
    const otherRepositoryId = "23d50ed5-c0bd-4245-9b6f-e3658d6290db";

    expect(
      store.updateTask(first.id, otherRepositoryId, "hijacked", "2026-07-15T14:00:00.000Z"),
    ).toBeFalse();
    expect(
      store.updateTask(first.id, repositoryId, "Revised first task.", "2026-07-15T14:00:00.000Z"),
    ).toBeTrue();
    expect(store.listTasks(repositoryId).find((entry) => entry.id === first.id)).toEqual({
      ...first,
      content: "Revised first task.",
      updatedAt: "2026-07-15T14:00:00.000Z",
    });

    expect(
      store.setTaskStatus(second.id, otherRepositoryId, "done", "2026-07-15T15:00:00.000Z"),
    ).toBeFalse();
    expect(
      store.setTaskStatus(second.id, repositoryId, "done", "2026-07-15T15:00:00.000Z"),
    ).toBeTrue();
    expect(
      store.listTasks(repositoryId).find((entry) => entry.id === second.id)?.status,
    ).toBe("done");

    expect(store.deleteTask(first.id, otherRepositoryId)).toBeFalse();
    expect(store.deleteTask(first.id, repositoryId)).toBeTrue();
    expect(store.listTasks(repositoryId).map(({ id }) => id)).toEqual([second.id]);
    expect(store.deleteTask(first.id, repositoryId)).toBeFalse();

    store.close();
  });

  test("persists worktree-scoped dispatch state and recovers unfinished runs", () => {
    const store = new AppStore(":memory:");
    store.saveProject(project());
    const dispatch: DispatchRecord = {
      schemaVersion: 6,
      id: "d4978442-f4bd-43ad-8db2-69784a84990f",
      providerId: "codex",
      repositoryId,
      baseWorktreeId: worktreeId,
      worktreeId,
      worktreePath: "/repo",
      branch: "backlogsmith/test-package",
      planId: "48f60b2f-0535-49aa-805d-171e9863be27",
      planTitle: "Recovery plan",
      packageId: "recovery",
      packageLogicalId: "logical-recovery",
      packageTitle: "Recovery",
      repositoryHead: "abc123",
      items: [],
      revisionNumber: 2,
      revisionStartedAt: "2026-07-15T15:00:00.000Z",
      revisionContext: { kind: "user-change" },
      revisionFeedback: [{
        id: "f25e4ba0-a24c-4693-8259-d0dc0f77ed4e",
        content: "Preserve this interrupted revision request.",
        requestedAt: "2026-07-15T15:00:00.000Z",
      }],
      pendingFeedback: [],
      revisions: [],
      activity: [{
        id: "turn-1:command-1",
        revisionNumber: 2,
        kind: "command",
        status: "running",
        title: "Running tests",
        detail: null,
        startedAt: "2026-07-15T15:01:00.000Z",
        completedAt: null,
      }],
      threadId: "thread-1",
      threadPresentationRevision: null,
      turnId: "turn-1",
      model: "test-model",
      reasoningEffort: "medium",
      status: "running",
      agentOutcome: null,
      taskResults: [],
      problem: null,
      finalResponse: null,
      validation: [],
      risks: [],
      reviewRequired: true,
      review: null,
      error: null,
      mergeStatus: "unavailable",
      mergeDetail: "The coding task has not completed",
      mergePreparation: null,
      mergedAt: null,
      mergeCommit: null,
      transitions: [
        {
          status: "running",
          at: "2026-07-15T15:00:00.000Z",
          initiator: "codex",
          detail: "Codex started the workspace turn",
        },
      ],
      createdAt: "2026-07-15T15:00:00.000Z",
      updatedAt: "2026-07-15T15:00:00.000Z",
    };
    store.recordDispatch(dispatch);
    expect(store.markWorktreeMissingByRoot(repositoryId, dispatch.worktreePath)).toBe(
      true,
    );
    expect(store.getWorktree(worktreeId)?.state).toBe("missing");
    expect(store.getDispatch(dispatch.id)).toEqual(dispatch);
    expect(store.listDispatches(worktreeId)).toEqual([dispatch]);
    expect(store.getActiveDispatch()).toEqual(dispatch);
    expect(
      store.interruptActiveDispatches(
        "2026-07-15T16:00:00.000Z",
        "Previous session ended",
      ),
    ).toBe(1);
    expect(store.listDispatches(worktreeId)[0]).toMatchObject({
      status: "interrupted",
      error: "Previous session ended",
      pendingFeedback: [{
        content: "Preserve this interrupted revision request.",
      }],
      activity: [{
        id: "turn-1:command-1",
        status: "failed",
        completedAt: "2026-07-15T16:00:00.000Z",
      }],
      updatedAt: "2026-07-15T16:00:00.000Z",
    });

    const reviewing: DispatchRecord = {
      ...dispatch,
      id: "7d438930-604f-4bb5-949b-6d1e9f6d52c0",
      status: "completed",
      agentOutcome: "succeeded",
      revisionNumber: 1,
      revisionFeedback: [],
      pendingFeedback: [],
      review: {
        status: "running",
        requestedAt: "2026-07-15T16:10:00.000Z",
        completedAt: null,
        acceptedAt: null,
        threadId: "review-thread",
        model: "review-model",
        summary: null,
        recommendation: null,
        criteria: [],
        changedFiles: [],
        validation: [],
        gaps: [],
        risks: [],
        worktreeFingerprint: "fingerprint",
        acceptedWorktreeFingerprint: null,
        error: null,
      },
      transitions: [],
      createdAt: "2026-07-15T16:10:00.000Z",
      updatedAt: "2026-07-15T16:10:00.000Z",
    };
    store.recordDispatch(reviewing);
    expect(
      store.interruptRunningReviews(
        "2026-07-15T16:20:00.000Z",
        "Review session ended",
      ),
    ).toBe(1);
    expect(store.getDispatch(reviewing.id)).toMatchObject({
      status: "completed",
      mergeStatus: "unavailable",
      review: {
        status: "failed",
        error: "Review session ended",
      },
      updatedAt: "2026-07-15T16:20:00.000Z",
    });
    store.close();
  });

  test("persists consultation turns and recovers an unfinished consultation", () => {
    const store = new AppStore(":memory:");
    store.saveProject(project());
    const consultation: ConsultationRecord = {
      schemaVersion: 1,
      id: "d4978442-f4bd-43ad-8db2-69784a84990f",
      repositoryId,
      worktreeId,
      worktreePath: "/repo",
      repositoryHead: "abc123",
      repositoryDirty: false,
      contextFingerprint: "context-1",
      scope: { kind: "project" },
      title: "Explore the architecture",
      threadId: "thread-consultation",
      model: "test-model",
      status: "running",
      turns: [{
        id: "7d438930-604f-4bb5-949b-6d1e9f6d52c0",
        question: "Which architecture direction is feasible?",
        status: "running",
        response: null,
        codexTurnId: "turn-consultation",
        model: "test-model",
        error: null,
        createdAt: "2026-07-18T10:00:00.000Z",
        completedAt: null,
      }],
      createdAt: "2026-07-18T10:00:00.000Z",
      updatedAt: "2026-07-18T10:00:00.000Z",
    };

    store.recordConsultation(consultation);
    expect(store.listRepositoryConsultations(repositoryId)).toEqual([consultation]);
    expect(store.getConsultation(consultation.id)).toEqual(consultation);
    expect(store.countActiveConsultations()).toBe(1);
    expect(store.interruptActiveConsultations(
      "2026-07-18T11:00:00.000Z",
      "Previous session ended",
    )).toBe(1);
    expect(store.getConsultation(consultation.id)).toMatchObject({
      status: "interrupted",
      turns: [{
        status: "interrupted",
        error: "Previous session ended",
        completedAt: "2026-07-18T11:00:00.000Z",
      }],
    });
    expect(store.countActiveConsultations()).toBe(0);
    const moved = store.getConsultation(consultation.id);
    expect(moved).not.toBeNull();
    store.updateConsultation({
      ...moved!,
      worktreePath: "/moved/repo",
    });
    expect(store.getConsultation(consultation.id)?.worktreePath).toBe("/moved/repo");
    store.close();
  });

  test("migrates legacy task content and resets incompatible derived records", async () => {
    const directory = await mkdtemp(join(tmpdir(), "backlogsmith-store-"));
    const databasePath = join(directory, "legacy.sqlite");
    try {
      const database = new Database(databasePath, { create: true });
      database.exec(`
        CREATE TABLE tasks (
          id TEXT PRIMARY KEY,
          project_path TEXT NOT NULL,
          title TEXT NOT NULL,
          details TEXT NOT NULL,
          status TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE plans (
          id TEXT PRIMARY KEY,
          project_path TEXT NOT NULL,
          created_at TEXT NOT NULL,
          thread_id TEXT NOT NULL,
          context_json TEXT NOT NULL,
          plan_json TEXT NOT NULL
        );
        CREATE TABLE dispatches (
          id TEXT PRIMARY KEY,
          project_path TEXT NOT NULL,
          status TEXT NOT NULL CHECK (
            status IN ('starting', 'running', 'completed', 'failed', 'interrupted')
          ),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          dispatch_json TEXT NOT NULL
        );
        INSERT INTO tasks VALUES (
          '79d4df1f-8e76-43ce-86dd-0ee1526ee935', '/repo', 'Legacy task', '',
          'inbox', '2026-07-15T12:00:00.000Z', '2026-07-15T12:00:00.000Z'
        );
      `);
      database.query(
        `INSERT INTO plans VALUES (?, '/repo', ?, 'thread-plan', '{}', ?)`,
      ).run(
        "48f60b2f-0535-49aa-805d-171e9863be27",
        "2026-07-15T13:00:00.000Z",
        JSON.stringify({
          id: "48f60b2f-0535-49aa-805d-171e9863be27",
          projectPath: "/repo",
          repositoryHead: "abc123",
          repositoryDirty: false,
          title: "Legacy plan",
          summary: "Preserve this plan",
          sourceTasks: [],
          contextFiles: [],
          items: [],
          risks: [],
          model: "test-model",
          createdAt: "2026-07-15T13:00:00.000Z",
        }),
      );
      database.query(
        `INSERT INTO dispatches VALUES (
          ?, '/repo', 'completed', ?, ?, ?
        )`,
      ).run(
        "d4978442-f4bd-43ad-8db2-69784a84990f",
        "2026-07-15T14:00:00.000Z",
        "2026-07-15T14:00:00.000Z",
        JSON.stringify({
          id: "d4978442-f4bd-43ad-8db2-69784a84990f",
          projectPath: "/repo",
          planId: "48f60b2f-0535-49aa-805d-171e9863be27",
          planTitle: "Legacy plan",
          repositoryHead: "abc123",
          items: [],
          threadId: "thread-legacy",
          turnId: "turn-legacy",
          model: "test-model",
          status: "completed",
          finalResponse: "Done",
          error: null,
          createdAt: "2026-07-15T14:00:00.000Z",
          updatedAt: "2026-07-15T14:00:00.000Z",
        }),
      );
      database.close();

      const store = new AppStore(databasePath);
      expect(store.listTasks(repositoryId)).toEqual([]);
      store.saveProject(project());
      expect(store.listTasks(repositoryId)).toEqual([
        expect.objectContaining({
          repositoryId,
          content: "Legacy task",
        }),
      ]);
      expect(store.listPlans(worktreeId)).toEqual([]);
      expect(store.listDispatches(worktreeId)).toEqual([]);
      expect(store.getSelectedWorktreeId()).toBeNull();
      store.close();

      const migratedDatabase = new Database(databasePath);
      const latestMigration = migratedDatabase
        .query<{ version: number }, []>(
          "SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1",
        )
        .get();
      expect(latestMigration?.version).toBe(10);
      migratedDatabase.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
