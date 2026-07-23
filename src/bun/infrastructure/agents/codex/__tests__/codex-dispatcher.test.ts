import { describe, expect, test } from "bun:test";
import { CodexDispatcher } from "../../../../../../src/bun/infrastructure/agents/codex";
import { CodexTurnStartUncertainError } from "../../../../../../src/bun/infrastructure/agents/codex";
import { DispatchStartUncertainError } from "../../../../../../src/bun/modules/dispatch";
import type { DispatchActivityUpdate } from "../../../../../../src/bun/modules/dispatch";
import type {
  DispatchRecord,
  PlanRecord,
  WorkPackage,
  WorktreeContext,
} from "../../../../../../src/shared/contracts";

const EXECUTION_MODEL = "gpt-5.6-sol";
const EXECUTION_EFFORT = "high";

const project: WorktreeContext = {
  repositoryId: "94bed121-3498-477e-bfa2-6842da2dd459",
  worktreeId: "ee81d076-8b94-48c1-87a7-ff1b49406799",
  root: "/managed/package",
  name: "repo",
  branch: "backlogsmith/package",
  head: "abc123",
  dirty: false,
};

const workPackage: WorkPackage = {
  id: "package",
  logicalId: "logical-package",
  title: "Implement package",
  summary: "One cohesive package.",
  commitMessage: "feat: implement package",
  executionMode: "parallel",
  dependsOn: [],
  requirementIds: ["requirement-1"],
  sourceTaskIds: ["79d4df1f-8e76-43ce-86dd-0ee1526ee935"],
  likelyFiles: ["src/index.ts"],
  tasks: [{
    id: "plan-item-1",
    title: "Implement behavior",
    description: "Implement the requested behavior.",
    prompt: "Implement the behavior with tests.",
    acceptanceCriteria: ["Tests pass"],
    requirementIds: ["requirement-1"],
    sourceTaskIds: ["79d4df1f-8e76-43ce-86dd-0ee1526ee935"],
  }],
};

const plan: PlanRecord = {
  schemaVersion: 2,
  id: "48f60b2f-0535-49aa-805d-171e9863be27",
  parentPlanId: null,
  generationMode: "full",
  contextFingerprint: "context-1",
  incrementalDepth: 0,
  repositoryId: project.repositoryId,
  worktreeId: project.worktreeId,
  worktreePath: project.root,
  repositoryHead: project.head,
  repositoryDirty: false,
  title: "Package plan",
  summary: "Implement one package.",
  sourceTasks: [{
    id: workPackage.sourceTaskIds[0]!,
    content: "Implement behavior",
    updatedAt: "2026-07-16T12:00:00.000Z",
  }],
  requirements: [{
    id: "requirement-1",
    sourceTaskId: workPackage.sourceTaskIds[0]!,
    title: "Implement behavior",
    description: "Implement the requested behavior.",
  }],
  contextFiles: [],
  packages: [workPackage],
  risks: [],
  model: "test-model",
  createdAt: "2026-07-16T12:00:00.000Z",
};

const dispatch: DispatchRecord = {
  schemaVersion: 6,
  id: "d4978442-f4bd-43ad-8db2-69784a84990f",
  providerId: "codex",
  repositoryId: project.repositoryId,
  baseWorktreeId: project.worktreeId,
  worktreeId: project.worktreeId,
  worktreePath: project.root,
  branch: project.branch,
  planId: plan.id,
  planTitle: plan.title,
  packageId: workPackage.id,
  packageLogicalId: workPackage.logicalId,
  packageTitle: workPackage.title,
  repositoryHead: project.head,
  items: workPackage.tasks.map((item, planItemIndex) => ({
    planItemIndex,
    title: item.title,
    prompt: item.prompt,
    acceptanceCriteria: item.acceptanceCriteria,
  })),
  revisionNumber: 2,
  revisionStartedAt: "2026-07-16T13:00:00.000Z",
  revisionFeedback: [],
  pendingFeedback: [],
  revisions: [],
  activity: [],
  threadId: "thread-1",
  threadPresentationRevision: null,
  turnId: null,
  model: EXECUTION_MODEL,
  reasoningEffort: EXECUTION_EFFORT,
  status: "starting",
  agentOutcome: null,
  revisionContext: { kind: "user-change" },
  taskResults: [],
  problem: null,
  finalResponse: null,
  validation: [],
  risks: [],
  reviewRequired: true,
  review: null,
  error: null,
  mergeStatus: "unavailable",
  mergeDetail: "Revision is starting",
  mergePreparation: null,
  mergedAt: null,
  mergeCommit: null,
  transitions: [],
  createdAt: "2026-07-16T12:00:00.000Z",
  updatedAt: "2026-07-16T13:00:00.000Z",
};

describe("CodexDispatcher", () => {
  test("requires and parses a structured semantic outcome", async () => {
    let receivedSchema: Record<string, unknown> | undefined;
    let preparedCommand = "";
    const activity: DispatchActivityUpdate[] = [];
    const dispatcher = new CodexDispatcher({
      listExecutionModels: async (command) => {
        expect(command).toBe("fake-codex");
        return [{
          id: EXECUTION_MODEL,
          model: EXECUTION_MODEL,
          displayName: "GPT-5.6 Sol",
          description: "Flagship coding model",
          isDefault: true,
          supportedReasoningEfforts: [{
            reasoningEffort: EXECUTION_EFFORT,
            description: "Deeper reasoning",
          }],
          defaultReasoningEffort: EXECUTION_EFFORT,
        }];
      },
      prepareWorkspaceTurn: async (command, model, reasoningEffort) => {
        preparedCommand = command;
        expect(model).toBe(EXECUTION_MODEL);
        expect(reasoningEffort).toBe(EXECUTION_EFFORT);
      },
      startWorkspaceTurn: async (
        _command,
        cwd,
        model,
        reasoningEffort,
        prompt,
        outputSchema,
        onActivity,
      ) => {
        expect(cwd).toBe(project.root);
        expect(model).toBe(EXECUTION_MODEL);
        expect(reasoningEffort).toBe(EXECUTION_EFFORT);
        expect(prompt).toContain("BacklogSmith owns the single package commit");
        expect(prompt).toContain(
          "Do not emit progress messages, partial results, or an outcome object",
        );
        expect(prompt).toContain(
          "The first outcome object you emit must be the final response",
        );
        expect(prompt).toContain(
          "documented option that disables only the nested tool sandbox",
        );
        expect(prompt).toContain(
          "treat an aggregate check as satisfied only when every constituent passes",
        );
        receivedSchema = outputSchema;
        onActivity?.({
          type: "item-completed",
          threadId: "thread-1",
          turnId: "turn-1",
          atMs: Date.parse("2026-07-16T12:01:00.000Z"),
          item: {
            id: "command-1",
            type: "commandExecution",
            command: "SECRET_TOKEN=hidden bun test",
            status: "completed",
            exitCode: 0,
            durationMs: 1_250,
            aggregatedOutput: "private output",
          },
        });
        onActivity?.({
          type: "plan-updated",
          threadId: "thread-1",
          turnId: "turn-1",
          atMs: Date.parse("2026-07-16T12:03:00.000Z"),
          explanation: "private reasoning",
          plan: [
            { step: "Inspect implementation", status: "completed" },
            { step: "Run focused tests", status: "inProgress" },
          ],
        });
        onActivity?.({
          type: "item-completed",
          threadId: "thread-1",
          turnId: "turn-1",
          atMs: Date.parse("2026-07-16T12:02:00.000Z"),
          item: {
            id: "files-1",
            type: "fileChange",
            status: "completed",
            changes: [{
              path: "/managed/package/src/index.ts",
              kind: "update",
              diff: "private diff",
            }],
          },
        });
        return {
          threadId: "thread-1",
          turnId: "turn-1",
          model: EXECUTION_MODEL,
          completion: Promise.resolve(JSON.stringify({
            outcome: "succeeded",
            summary: "Implemented and verified the package.",
            validation: ["bun test passed"],
            risks: [],
            taskResults: [{
              packageOrder: 1,
              implementation: "completed",
              verification: "passed",
              evidence: ["bun test passed"],
              gaps: [],
            }],
          })),
        };
      },
      startWorkspaceFollowupTurn: async () => {
        throw new Error("Unexpected follow-up turn");
      },
      appendReadableReportTurn: async () => {
        throw new Error("Unexpected presentation turn");
      },
      interruptWorkspaceTurn: async () => undefined,
    }, async () => ({
      command: "fake-codex",
      source: "path",
      version: "test",
      warning: null,
    }));

    await expect(dispatcher.listModels()).resolves.toEqual([
      expect.objectContaining({ model: EXECUTION_MODEL }),
    ]);
    await dispatcher.prepare(EXECUTION_MODEL, EXECUTION_EFFORT);
    expect(preparedCommand).toBe("fake-codex");
    const execution = await dispatcher.start({
      model: EXECUTION_MODEL,
      reasoningEffort: EXECUTION_EFFORT,
      onActivity: (event) => activity.push(event),
      project,
      plan,
      workPackage,
    });
    expect(receivedSchema).toMatchObject({ type: "object", additionalProperties: false });
    expect(activity).toEqual([
      {
        at: "2026-07-16T12:01:00.000Z",
        detail: "Completed · 1.3s",
        id: "turn-1:command-1",
        kind: "command",
        status: "completed",
        title: "Tests completed",
      },
      {
        at: "2026-07-16T12:03:00.000Z",
        detail: "1 of 2 steps complete",
        id: "turn-1:plan",
        kind: "plan",
        status: "running",
        title: "Run focused tests",
      },
      {
        at: "2026-07-16T12:02:00.000Z",
        detail: "src/index.ts",
        id: "turn-1:files-1",
        kind: "file-change",
        status: "completed",
        title: "Updated files",
      },
    ]);
    expect(JSON.stringify(activity)).not.toContain("SECRET_TOKEN");
    expect(JSON.stringify(activity)).not.toContain("private");
    await expect(execution.completion).resolves.toEqual({
      outcome: "succeeded",
      summary: "Implemented and verified the package.",
      validation: ["bun test passed"],
      risks: [],
      taskResults: [{
        planItemIndex: 0,
        implementation: "completed",
        verification: "passed",
        evidence: ["bun test passed"],
        gaps: [],
      }],
    });
  });

  test("converts an uncertain Codex turn start into a retained dispatch state signal", async () => {
    const dispatcher = new CodexDispatcher({
      startWorkspaceTurn: async () => {
        throw new CodexTurnStartUncertainError(
          "thread-uncertain",
          "client-message-uncertain",
          new Error("turn/start timed out"),
        );
      },
      startWorkspaceFollowupTurn: async () => {
        throw new Error("Unexpected follow-up turn");
      },
      appendReadableReportTurn: async () => {
        throw new Error("Unexpected presentation turn");
      },
      interruptWorkspaceTurn: async () => undefined,
    }, async () => ({
      command: "fake-codex",
      source: "path",
      version: "test",
      warning: null,
    }));

    try {
      await dispatcher.start({
        model: EXECUTION_MODEL,
        reasoningEffort: EXECUTION_EFFORT,
        onActivity: () => undefined,
        project,
        plan,
        workPackage,
      });
      throw new Error("Expected dispatcher.start to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(DispatchStartUncertainError);
      expect(error).toMatchObject({
        threadId: "thread-uncertain",
      });
    }
  });

  test("continues the same thread with scoped package revision feedback", async () => {
    let receivedPrompt = "";
    const dispatcher = new CodexDispatcher({
      startWorkspaceTurn: async () => {
        throw new Error("Unexpected initial turn");
      },
      startWorkspaceFollowupTurn: async (
        _command,
        threadId,
        cwd,
        model,
        reasoningEffort,
        prompt,
      ) => {
        expect(threadId).toBe("thread-1");
        expect(cwd).toBe(dispatch.worktreePath);
        expect(model).toBe(EXECUTION_MODEL);
        expect(reasoningEffort).toBe(EXECUTION_EFFORT);
        receivedPrompt = prompt;
        return {
          threadId,
          turnId: "turn-2",
          model: EXECUTION_MODEL,
          completion: Promise.resolve(JSON.stringify({
            outcome: "succeeded",
            summary: "Applied and verified the requested changes.",
            validation: ["bun test passed"],
            risks: [],
            taskResults: [{
              packageOrder: 1,
              implementation: "completed",
              verification: "passed",
              evidence: ["bun test passed"],
              gaps: [],
            }],
          })),
        };
      },
      appendReadableReportTurn: async () => {
        throw new Error("Unexpected presentation turn");
      },
      interruptWorkspaceTurn: async () => undefined,
    }, async () => ({
      command: "fake-codex",
      source: "path",
      version: "test",
      warning: null,
    }));

    const execution = await dispatcher.revise({
      onActivity: () => undefined,
      dispatch,
      feedback: [{
        id: "7d438930-604f-4bb5-949b-6d1e9f6d52c0",
        content: "Keep the retry action disabled while recovery is running.",
        requestedAt: "2026-07-16T13:00:00.000Z",
      }],
    });
    expect(execution.threadId).toBe("thread-1");
    expect(receivedPrompt).toContain("same managed worktree");
    expect(receivedPrompt).toContain("Keep the retry action disabled");
    expect(receivedPrompt).toContain("one final package commit");
    expect(receivedPrompt).not.toContain("priorRequestedChanges");
    await expect(execution.completion).resolves.toMatchObject({
      outcome: "succeeded",
    });
  });

  test("tells conflict revisions to leave Git staging to BacklogSmith", async () => {
    let receivedPrompt = "";
    const dispatcher = new CodexDispatcher({
      startWorkspaceTurn: async () => {
        throw new Error("Unexpected initial turn");
      },
      startWorkspaceFollowupTurn: async (
        _command,
        threadId,
        _cwd,
        _model,
        _reasoningEffort,
        prompt,
      ) => {
        receivedPrompt = prompt;
        return {
          threadId,
          turnId: "turn-conflict",
          model: EXECUTION_MODEL,
          completion: Promise.resolve(JSON.stringify({
            outcome: "succeeded",
            summary: "Resolved the prepared conflict contents.",
            validation: ["bun test passed"],
            risks: [],
            taskResults: [{
              packageOrder: 1,
              implementation: "completed",
              verification: "passed",
              evidence: ["bun test passed"],
              gaps: [],
            }],
          })),
        };
      },
      appendReadableReportTurn: async () => {
        throw new Error("Unexpected presentation turn");
      },
      interruptWorkspaceTurn: async () => undefined,
    }, async () => ({
      command: "fake-codex",
      source: "path",
      version: "test",
      warning: null,
    }));
    const conflictDispatch: DispatchRecord = {
      ...dispatch,
      revisionContext: {
        kind: "conflict-resolution",
        preparation: {
          baseHead: "def456",
          packageHead: "abc123",
          mergeBase: "abc123",
          checkedAt: "2026-07-16T13:00:00.000Z",
          conflicts: [{
            path: "src/index.ts",
            kind: "Both modified",
            baseDiff: "base diff",
            packageDiff: "package diff",
            conflictDiff: "combined diff",
          }],
          truncated: false,
        },
      },
    };

    const execution = await dispatcher.revise({
      onActivity: () => undefined,
      dispatch: conflictDispatch,
      feedback: [{
        id: "7d438930-604f-4bb5-949b-6d1e9f6d52c0",
        content: "Resolve and stage every conflict.",
        requestedAt: "2026-07-16T13:00:00.000Z",
      }],
    });

    expect(receivedPrompt).toContain("do not stage files or modify Git metadata");
    expect(receivedPrompt).toContain("BacklogSmith will stage exactly the prepared conflict paths");
    expect(receivedPrompt).toContain("telling you to stage resolved files is superseded");
    expect(receivedPrompt).toContain("Do not stage, unstage, commit");
    await expect(execution.completion).resolves.toMatchObject({ outcome: "succeeded" });
  });

  test("prepares a human-readable report in the existing package thread", async () => {
    const received: Array<{
      command: string;
      cwd: string;
      model: string;
      reasoningEffort: string | null;
      report: string;
      threadId: string;
    }> = [];
    const dispatcher = new CodexDispatcher({
      startWorkspaceTurn: async () => {
        throw new Error("Unexpected initial turn");
      },
      startWorkspaceFollowupTurn: async () => {
        throw new Error("Unexpected revision turn");
      },
      appendReadableReportTurn: async (
        command,
        threadId,
        cwd,
        model,
        reasoningEffort,
        report,
      ) => {
        received.push({ command, cwd, model, reasoningEffort, report, threadId });
      },
      interruptWorkspaceTurn: async () => undefined,
    }, async () => ({
      command: "fake-codex",
      source: "path",
      version: "test",
      warning: null,
    }));

    await dispatcher.prepareThreadForViewing({
      ...dispatch,
      status: "completed",
      agentOutcome: "succeeded",
      finalResponse: "Implemented and verified the package.",
      validation: ["bun test passed"],
      risks: ["Manual visual verification remains"],
      taskResults: [{
        planItemIndex: 0,
        implementation: "completed",
        verification: "passed",
        evidence: ["bun test passed"],
        gaps: [],
      }],
    });

    expect(received).toEqual([{
      command: "fake-codex",
      cwd: project.root,
      model: EXECUTION_MODEL,
      reasoningEffort: EXECUTION_EFFORT,
      threadId: "thread-1",
      report: `# Implement package

**Revision 2 · Completed**

## Summary

Implemented and verified the package.

## Tasks

- Implement behavior: completed · passed

## Validation

- bun test passed

## Remaining risks

- Manual visual verification remains`,
    }]);
  });
});
