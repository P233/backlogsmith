import { describe, expect, test } from "bun:test";
import { CodexDispatcher } from "../src/bun/codex-dispatcher";
import { CodexTurnStartUncertainError } from "../src/bun/codex";
import { DispatchStartUncertainError } from "../src/bun/dispatch-service";
import type {
  DispatchRecord,
  PlanRecord,
  WorkPackage,
  WorktreeContext,
} from "../src/shared/rpc";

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
  schemaVersion: 3,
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
  threadId: "thread-1",
  turnId: null,
  model: null,
  status: "starting",
  agentOutcome: null,
  finalResponse: null,
  validation: [],
  risks: [],
  reviewRequired: true,
  review: null,
  error: null,
  mergeStatus: "unavailable",
  mergeDetail: "Revision is starting",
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
    const dispatcher = new CodexDispatcher({
      prepareWorkspaceTurn: async (command) => {
        preparedCommand = command;
      },
      startWorkspaceTurn: async (_command, cwd, prompt, outputSchema) => {
        expect(cwd).toBe(project.root);
        expect(prompt).toContain("BacklogSmith owns the single package commit");
        receivedSchema = outputSchema;
        return {
          threadId: "thread-1",
          turnId: "turn-1",
          model: "gpt-5.3-codex-spark",
          completion: Promise.resolve(JSON.stringify({
            outcome: "succeeded",
            summary: "Implemented and verified the package.",
            validation: ["bun test passed"],
            risks: [],
          })),
        };
      },
      startWorkspaceFollowupTurn: async () => {
        throw new Error("Unexpected follow-up turn");
      },
      interruptWorkspaceTurn: async () => undefined,
    }, async () => ({
      command: "fake-codex",
      source: "path",
      version: "test",
      warning: null,
    }));

    await dispatcher.prepare();
    expect(preparedCommand).toBe("fake-codex");
    const execution = await dispatcher.start({ project, plan, workPackage });
    expect(receivedSchema).toMatchObject({ type: "object", additionalProperties: false });
    await expect(execution.completion).resolves.toEqual({
      outcome: "succeeded",
      summary: "Implemented and verified the package.",
      validation: ["bun test passed"],
      risks: [],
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
      interruptWorkspaceTurn: async () => undefined,
    }, async () => ({
      command: "fake-codex",
      source: "path",
      version: "test",
      warning: null,
    }));

    try {
      await dispatcher.start({ project, plan, workPackage });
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
        prompt,
      ) => {
        expect(threadId).toBe("thread-1");
        expect(cwd).toBe(dispatch.worktreePath);
        receivedPrompt = prompt;
        return {
          threadId,
          turnId: "turn-2",
          model: "gpt-5.3-codex-spark",
          completion: Promise.resolve(JSON.stringify({
            outcome: "succeeded",
            summary: "Applied and verified the requested changes.",
            validation: ["bun test passed"],
            risks: [],
          })),
        };
      },
      interruptWorkspaceTurn: async () => undefined,
    }, async () => ({
      command: "fake-codex",
      source: "path",
      version: "test",
      warning: null,
    }));

    const execution = await dispatcher.revise({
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
});
