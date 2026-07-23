import { describe, expect, test } from "bun:test";
import {
  applyIncrementalPlan,
  incrementalPlanSchema,
  materializeFullPlan,
} from "../../../../../src/bun/modules/planning";
import type { PlanRecord, TaskItem, WorktreeContext } from "../../../../../src/shared/contracts";

const firstTaskId = "79d4df1f-8e76-43ce-86dd-0ee1526ee935";
const secondTaskId = "14e97740-dfd3-44ad-8a21-4f518af5b9b0";
const thirdTaskId = "853d7f3f-b26f-4336-a240-bfeb5cf46d25";
const fourthTaskId = "7656df0d-81c5-4831-a098-7eab82f14bc7";
const fifthTaskId = "1d781544-2a9b-441b-8dbb-a5fea3b3ed11";
const project: WorktreeContext = {
  repositoryId: "94bed121-3498-477e-bfa2-6842da2dd459",
  worktreeId: "ee81d076-8b94-48c1-87a7-ff1b49406799",
  root: "/repo",
  name: "repo",
  branch: "main",
  head: "abc123",
  dirty: false,
};

function task(id: string, content: string): TaskItem {
  return {
    id,
    repositoryId: project.repositoryId,
    content,
    status: "inbox",
    createdAt: "2026-07-17T10:00:00.000Z",
    updatedAt: "2026-07-17T10:00:00.000Z",
  };
}

function createIds(prefix = "entity"): () => string {
  let index = 0;
  return () => `${prefix}-${++index}`;
}

function basePlan(): PlanRecord {
  return materializeFullPlan({
    basePlan: null,
    contextFiles: ["README.md"],
    contextFingerprint: "context-1",
    createId: createIds(),
    createdAt: "2026-07-17T10:00:00.000Z",
    generated: {
      title: "Renderer plan",
      summary: "Improve renderer behavior.",
      packages: [{
        id: "renderer",
        title: "Improve renderer",
        summary: "Keep renderer changes together.",
        commitMessage: "fix: improve renderer",
        executionMode: "parallel",
        dependsOn: [],
        sourceTaskIds: [firstTaskId],
        likelyFiles: ["src/App.tsx"],
        tasks: [{
          title: "Fix project switching",
          description: "Avoid unnecessary renderer work.",
          prompt: "Fix project switching and add focused tests.",
          acceptanceCriteria: ["Project switching remains stable"],
          sourceTaskIds: [firstTaskId],
        }],
      }],
      risks: [],
    },
    lockedPackageLogicalIds: new Set(),
    model: "test-model",
    planId: "48f60b2f-0535-49aa-805d-171e9863be27",
    project,
    nonReusablePackageLogicalIds: new Set(),
    tasks: [task(firstTaskId, "Fix project switching")],
  });
}

describe("plan revisions", () => {
  test("materializes requirement and stable node identities around a full plan", () => {
    const plan = basePlan();
    expect(plan).toMatchObject({
      schemaVersion: 2,
      parentPlanId: null,
      generationMode: "full",
      contextFingerprint: "context-1",
      incrementalDepth: 0,
    });
    expect(plan.requirements).toHaveLength(1);
    expect(plan.packages[0]?.logicalId).toBeTruthy();
    expect(plan.packages[0]?.tasks[0]?.id).toBeTruthy();
    expect(plan.packages[0]?.tasks[0]?.requirementIds).toEqual([
      plan.requirements[0]!.id,
    ]);
  });

  test("does not reuse a merged package identity for newly planned work", () => {
    const base = basePlan();
    const replanned = materializeFullPlan({
      basePlan: base,
      contextFiles: [],
      contextFingerprint: "context-2",
      createId: createIds("replanned"),
      createdAt: "2026-07-17T11:00:00.000Z",
      generated: {
        title: base.title,
        summary: base.summary,
        packages: [{
          id: "renderer",
          title: "Renderer follow-up",
          summary: "Implement work discovered after the merge.",
          commitMessage: "fix: follow up renderer work",
          executionMode: "parallel",
          dependsOn: [],
          sourceTaskIds: [firstTaskId],
          likelyFiles: ["src/App.tsx"],
          tasks: [{
            title: "Implement renderer follow-up",
            description: "Complete the remaining renderer requirement.",
            prompt: "Implement and verify the renderer follow-up.",
            acceptanceCriteria: ["The follow-up is complete"],
            sourceTaskIds: [firstTaskId],
          }],
        }],
        risks: [],
      },
      lockedPackageLogicalIds: new Set(),
      model: "test-model",
      planId: "68ef53ac-3c1c-44ed-8d79-8294a4022c7d",
      project,
      nonReusablePackageLogicalIds: new Set([base.packages[0]!.logicalId]),
      tasks: [task(firstTaskId, "Fix project switching")],
    });

    expect(replanned.packages[0]?.logicalId).not.toBe(base.packages[0]?.logicalId);
  });

  test("reuses stable identities without retaining removed source coverage", () => {
    const base = basePlan();
    const replanned = materializeFullPlan({
      basePlan: base,
      contextFiles: [],
      contextFingerprint: "context-2",
      createId: createIds("replanned"),
      createdAt: "2026-07-17T11:00:00.000Z",
      generated: {
        title: base.title,
        summary: base.summary,
        packages: [{
          id: "renderer",
          title: "Improve renderer",
          summary: "Keep renderer changes together.",
          commitMessage: "fix: improve renderer",
          executionMode: "parallel",
          dependsOn: [],
          sourceTaskIds: [secondTaskId],
          likelyFiles: ["src/App.tsx"],
          tasks: [{
            title: "Fix project switching",
            description: "Apply the remaining project switching requirement.",
            prompt: "Implement and verify the remaining project switching requirement.",
            acceptanceCriteria: ["The remaining requirement is complete"],
            sourceTaskIds: [secondTaskId],
          }],
        }],
        risks: [],
      },
      lockedPackageLogicalIds: new Set(),
      model: "test-model",
      planId: "68ef53ac-3c1c-44ed-8d79-8294a4022c7d",
      project,
      nonReusablePackageLogicalIds: new Set(),
      tasks: [task(secondTaskId, "Complete the remaining switching work")],
    });

    expect(replanned.packages[0]?.logicalId).toBe(base.packages[0]?.logicalId);
    expect(replanned.packages[0]?.sourceTaskIds).toEqual([secondTaskId]);
    expect(replanned.requirements.map((item) => item.sourceTaskId)).toEqual([
      secondTaskId,
    ]);
  });

  test("keeps distinct stable item identities when titles repeat", () => {
    const generated = {
      title: "Repeated titles",
      summary: "Keep distinct work items stable.",
      packages: [{
        id: "renderer",
        title: "Improve renderer",
        summary: "Keep renderer changes together.",
        commitMessage: "fix: improve renderer",
        executionMode: "parallel" as const,
        dependsOn: [],
        sourceTaskIds: [firstTaskId],
        likelyFiles: ["src/App.tsx"],
        tasks: Array.from({ length: 2 }, (_, index) => ({
          title: "Verify renderer",
          description: `Verify renderer scenario ${index + 1}.`,
          prompt: `Verify renderer scenario ${index + 1} with focused tests.`,
          acceptanceCriteria: [`Scenario ${index + 1} is covered`],
          sourceTaskIds: [firstTaskId],
        })),
      }],
      risks: [],
    };
    const base = materializeFullPlan({
      basePlan: null,
      contextFiles: [],
      contextFingerprint: "context-1",
      createId: createIds("base"),
      createdAt: "2026-07-17T10:00:00.000Z",
      generated,
      lockedPackageLogicalIds: new Set(),
      model: "test-model",
      nonReusablePackageLogicalIds: new Set(),
      planId: "48f60b2f-0535-49aa-805d-171e9863be27",
      project,
      tasks: [task(firstTaskId, "Verify two renderer scenarios")],
    });
    const replanned = materializeFullPlan({
      basePlan: base,
      contextFiles: [],
      contextFingerprint: "context-2",
      createId: createIds("replanned"),
      createdAt: "2026-07-17T11:00:00.000Z",
      generated,
      lockedPackageLogicalIds: new Set(),
      model: "test-model",
      nonReusablePackageLogicalIds: new Set(),
      planId: "68ef53ac-3c1c-44ed-8d79-8294a4022c7d",
      project,
      tasks: [task(firstTaskId, "Verify two renderer scenarios")],
    });

    expect(new Set(replanned.packages[0]!.tasks.map((item) => item.id)).size).toBe(2);
    expect(replanned.packages[0]!.tasks.map((item) => item.id)).toEqual(
      base.packages[0]!.tasks.map((item) => item.id),
    );
  });

  test("applies duplicate, amend, append and add-package operations atomically", () => {
    const base = basePlan();
    const workPackage = base.packages[0]!;
    const item = workPackage.tasks[0]!;
    const patch = incrementalPlanSchema.parse({
      decision: "patch",
      reason: "All additions have bounded targets",
      title: "Expanded renderer plan",
      summary: "Apply local renderer additions.",
      operations: [
        {
          type: "duplicate",
          sourceTaskIds: [secondTaskId],
          targetPackageLogicalId: workPackage.logicalId,
          targetPlanItemId: item.id,
        },
        {
          type: "amend-item",
          targetPackageLogicalId: workPackage.logicalId,
          targetPlanItemId: item.id,
          item: {
            title: "Fix and measure project switching",
            description: "Avoid unnecessary renderer work and measure it.",
            prompt: "Fix project switching, measure renders, and add focused tests.",
            acceptanceCriteria: ["Project switching remains stable", "Renders are measured"],
            preserveRequirementIds: item.requirementIds,
            sourceTaskIds: [thirdTaskId],
          },
        },
        {
          type: "append-item",
          targetPackageLogicalId: workPackage.logicalId,
          item: {
            title: "Polish the project indicator",
            description: "Add the small visual follow-up.",
            prompt: "Polish the project indicator without broad styling changes.",
            acceptanceCriteria: ["The indicator follows the compact visual system"],
            preserveRequirementIds: [],
            sourceTaskIds: [fourthTaskId],
          },
        },
        {
          type: "add-package",
          package: {
            id: "renderer-docs",
            title: "Document renderer behavior",
            summary: "Keep documentation independent.",
            commitMessage: "docs: explain renderer behavior",
            executionMode: "parallel",
            dependsOn: [],
            sourceTaskIds: [fifthTaskId],
            likelyFiles: ["README.md"],
            tasks: [{
              title: "Document project switching",
              description: "Explain the stabilized renderer behavior.",
              prompt: "Update the focused renderer documentation.",
              acceptanceCriteria: ["Documentation describes project switching"],
              preserveRequirementIds: [],
              sourceTaskIds: [fifthTaskId],
            }],
          },
        },
      ],
      risks: [],
    });
    const plan = applyIncrementalPlan({
      basePlan: base,
      contextFiles: ["README.md"],
      contextFingerprint: "context-1",
      createId: createIds("patch"),
      createdAt: "2026-07-17T11:00:00.000Z",
      lockedPackageLogicalIds: new Set(),
      model: "test-model",
      newTasks: [
        task(secondTaskId, "Same project switching issue"),
        task(thirdTaskId, "Measure renderer work too"),
        task(fourthTaskId, "Polish the indicator"),
        task(fifthTaskId, "Document the behavior"),
      ],
      patch,
      planId: "68ef53ac-3c1c-44ed-8d79-8294a4022c7d",
      project,
    });

    expect(plan.generationMode).toBe("incremental");
    expect(plan.parentPlanId).toBe(base.id);
    expect(plan.sourceTasks).toHaveLength(5);
    expect(plan.requirements).toHaveLength(5);
    expect(plan.packages).toHaveLength(2);
    expect(plan.packages[0]?.tasks).toHaveLength(2);
    expect(plan.packages[0]?.tasks[0]?.sourceTaskIds).toEqual([
      firstTaskId,
      secondTaskId,
      thirdTaskId,
    ]);
  });

  test("rejects a patch that mutates a locked package", () => {
    const base = basePlan();
    const workPackage = base.packages[0]!;
    const item = workPackage.tasks[0]!;
    const patch = incrementalPlanSchema.parse({
      decision: "patch",
      reason: "Attempt a locked amendment",
      title: base.title,
      summary: base.summary,
      operations: [{
        type: "duplicate",
        sourceTaskIds: [secondTaskId],
        targetPackageLogicalId: workPackage.logicalId,
        targetPlanItemId: item.id,
      }],
      risks: [],
    });
    expect(() => applyIncrementalPlan({
      basePlan: base,
      contextFiles: [],
      contextFingerprint: "context-1",
      createId: createIds("locked"),
      createdAt: "2026-07-17T11:00:00.000Z",
      lockedPackageLogicalIds: new Set([workPackage.logicalId]),
      model: "test-model",
      newTasks: [task(secondTaskId, "Follow up")],
      patch,
      planId: "68ef53ac-3c1c-44ed-8d79-8294a4022c7d",
      project,
    })).toThrow("attempted to modify locked package");
  });

  test("replaces a bounded unlocked subgraph without dropping requirements", () => {
    const base = basePlan();
    const workPackage = base.packages[0]!;
    const requirementId = workPackage.requirementIds[0]!;
    const patch = incrementalPlanSchema.parse({
      decision: "patch",
      reason: "Split renderer work into implementation and verification",
      title: base.title,
      summary: base.summary,
      operations: [{
        type: "replace-subgraph",
        targetPackageLogicalIds: [workPackage.logicalId],
        replacements: [{
          preserveLogicalId: workPackage.logicalId,
          package: {
            id: "renderer",
            title: "Improve renderer",
            summary: "Implement renderer stability.",
            commitMessage: "fix: improve renderer",
            executionMode: "parallel",
            dependsOn: [],
            sourceTaskIds: [firstTaskId],
            likelyFiles: ["src/App.tsx"],
            tasks: [{
              title: "Fix project switching",
              description: "Avoid unnecessary renderer work.",
              prompt: "Fix project switching.",
              acceptanceCriteria: ["Project switching remains stable"],
              preserveRequirementIds: [requirementId],
              sourceTaskIds: [firstTaskId],
            }],
          },
        }],
      }],
      risks: [],
    });
    const plan = applyIncrementalPlan({
      basePlan: base,
      contextFiles: [],
      contextFingerprint: "context-1",
      createId: createIds("subgraph"),
      createdAt: "2026-07-17T11:00:00.000Z",
      lockedPackageLogicalIds: new Set(),
      model: "test-model",
      newTasks: [],
      patch,
      planId: "68ef53ac-3c1c-44ed-8d79-8294a4022c7d",
      project,
    });
    expect(plan.packages[0]?.logicalId).toBe(workPackage.logicalId);
    expect(plan.packages[0]?.requirementIds).toContain(requirementId);
  });

  test("rejects cumulative incremental growth beyond one package's task limit", () => {
    const base = basePlan();
    const workPackage = base.packages[0]!;
    const newTasks = Array.from({ length: 20 }, (_, index) =>
      task(crypto.randomUUID(), `Follow-up ${index + 1}`)
    );
    const patch = incrementalPlanSchema.parse({
      decision: "patch",
      reason: "Attempt to append too many planned tasks",
      title: base.title,
      summary: base.summary,
      operations: newTasks.map((source, index) => ({
        type: "append-item",
        targetPackageLogicalId: workPackage.logicalId,
        item: {
          title: `Follow-up ${index + 1}`,
          description: "Implement one follow-up.",
          prompt: "Implement and verify the follow-up.",
          acceptanceCriteria: ["The follow-up is complete"],
          preserveRequirementIds: [],
          sourceTaskIds: [source.id],
        },
      })),
      risks: [],
    });

    expect(() => applyIncrementalPlan({
      basePlan: base,
      contextFiles: [],
      contextFingerprint: "context-1",
      createId: createIds("bounded"),
      createdAt: "2026-07-17T11:00:00.000Z",
      lockedPackageLogicalIds: new Set(),
      model: "test-model",
      newTasks,
      patch,
      planId: "68ef53ac-3c1c-44ed-8d79-8294a4022c7d",
      project,
    })).toThrow("cannot contain more than 20 planned tasks");
  });
});
