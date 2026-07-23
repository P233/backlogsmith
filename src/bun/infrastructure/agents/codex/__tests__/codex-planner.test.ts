import { describe, expect, test } from "bun:test";
import { CodexPlanner } from "../../../../../../src/bun/infrastructure/agents/codex";
import type {
  PlanItem,
  PlanRecord,
  WorkPackage,
  WorktreeContext,
} from "../../../../../../src/shared/contracts";

const project: WorktreeContext = {
  repositoryId: "94bed121-3498-477e-bfa2-6842da2dd459",
  worktreeId: "ee81d076-8b94-48c1-87a7-ff1b49406799",
  root: "/repo",
  name: "repo",
  branch: "main",
  head: "abc123",
  dirty: false,
};

describe("CodexPlanner", () => {
  test("falls back before starting Codex when incremental context exceeds its budget", async () => {
    const sourceIds = Array.from({ length: 200 }, (_, index) =>
      `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`
    );
    const requirementIds = sourceIds.map((_, index) => `requirement-${index}`);
    const packages: WorkPackage[] = Array.from({ length: 3 }, (_, packageIndex) => {
      const tasks: PlanItem[] = Array.from({ length: 8 }, (_, taskIndex) => ({
        id: `plan-item-${packageIndex}-${taskIndex}`,
        title: `Large candidate task ${packageIndex}-${taskIndex}`,
        description: "d".repeat(1_000),
        prompt: "p".repeat(2_000),
        acceptanceCriteria: Array.from({ length: 8 }, () => "c".repeat(400)),
        requirementIds,
        sourceTaskIds: sourceIds,
      }));
      return {
        id: `large-package-${packageIndex}`,
        logicalId: `logical-large-package-${packageIndex}`,
        title: `Large package ${packageIndex}`,
        summary: "s".repeat(1_200),
        commitMessage: `feat: large package ${packageIndex}`,
        executionMode: "parallel",
        dependsOn: [],
        requirementIds,
        sourceTaskIds: sourceIds,
        likelyFiles: [],
        tasks,
      };
    });
    const basePlan: PlanRecord = {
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
      repositoryDirty: project.dirty,
      title: "Large plan",
      summary: "Exercise the incremental prompt budget.",
      sourceTasks: sourceIds.map((id) => ({
        id,
        content: "Existing source",
        updatedAt: "2026-07-17T10:00:00.000Z",
      })),
      requirements: sourceIds.map((sourceTaskId, index) => ({
        id: requirementIds[index]!,
        sourceTaskId,
        title: `Requirement ${index}`,
        description: "Existing requirement",
      })),
      contextFiles: [],
      packages,
      risks: [],
      model: "test-model",
      createdAt: "2026-07-17T10:00:00.000Z",
    };
    const planner = new CodexPlanner({} as never);

    const result = await planner.generateIncremental({
      project,
      newTasks: [{
        id: "853d7f3f-b26f-4336-a240-bfeb5cf46d25",
        repositoryId: project.repositoryId,
        content: "Add one small follow-up",
        status: "inbox",
        createdAt: "2026-07-17T11:00:00.000Z",
        updatedAt: "2026-07-17T11:00:00.000Z",
      }],
      basePlan,
      candidates: packages,
      compactContext: {
        project: {
          name: project.name,
          branch: project.branch,
          head: project.head,
          dirty: project.dirty,
        },
        topLevelEntries: [],
        workingTreeChanges: [],
        recentCommits: [],
        contextFiles: [],
        warnings: [],
      },
      lockedPackageLogicalIds: [],
    });

    expect(result).toMatchObject({
      threadId: "",
      model: "",
      output: {
        decision: "full-replan",
        reason: "The bounded incremental planning context exceeded its size limit",
      },
    });
  });
});
