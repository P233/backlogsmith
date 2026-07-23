import { z } from "zod";
import type {
  PlanItem,
  PlanRecord,
  PlanRequirement,
  TaskItem,
  WorkPackage,
  WorktreeContext,
} from "../../../shared/contracts";

const MAX_PACKAGE_TASKS = 20;
const MAX_PLAN_PACKAGES = 30;

export const generatedPlanItemSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(4_000),
  prompt: z.string().trim().min(1).max(12_000),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(1_000)).min(1).max(12),
  sourceTaskIds: z.array(z.string().uuid()).min(1).max(200).refine(
    (ids) => new Set(ids).size === ids.length,
    "A planned task contains duplicate source input IDs",
  ),
});

export const generatedWorkPackageSchema = z.object({
  id: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(4_000),
  commitMessage: z.string().trim().min(1).max(200),
  executionMode: z.enum(["sequential", "parallel"]),
  dependsOn: z.array(z.string().trim().min(1).max(64)).max(30).refine(
    (ids) => new Set(ids).size === ids.length,
    "A work package contains duplicate dependencies",
  ),
  sourceTaskIds: z.array(z.string().uuid()).min(1).max(200).refine(
    (ids) => new Set(ids).size === ids.length,
    "A work package contains duplicate source input IDs",
  ),
  likelyFiles: z.array(z.string().trim().min(1).max(500)).max(30),
  tasks: z.array(generatedPlanItemSchema).min(1).max(MAX_PACKAGE_TASKS),
});

export const generatedPlanSchema = z.object({
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(2_000),
  packages: z.array(generatedWorkPackageSchema).max(MAX_PLAN_PACKAGES),
  risks: z.array(z.string().trim().min(1).max(1_000)).max(20),
});

const incrementalPlanItemSchema = generatedPlanItemSchema.extend({
  preserveRequirementIds: z.array(z.string().trim().min(1)).max(200).default([]),
});

const replacementPackageSchema = z.object({
  preserveLogicalId: z.string().trim().min(1).nullable(),
  package: generatedWorkPackageSchema.extend({
    tasks: z.array(incrementalPlanItemSchema).min(1).max(20),
  }),
});

const incrementalOperationSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("duplicate"),
    sourceTaskIds: z.array(z.string().uuid()).min(1).max(200),
    targetPackageLogicalId: z.string().trim().min(1),
    targetPlanItemId: z.string().trim().min(1),
  }),
  z.object({
    type: z.literal("amend-item"),
    targetPackageLogicalId: z.string().trim().min(1),
    targetPlanItemId: z.string().trim().min(1),
    item: incrementalPlanItemSchema,
  }),
  z.object({
    type: z.literal("append-item"),
    targetPackageLogicalId: z.string().trim().min(1),
    item: incrementalPlanItemSchema,
  }),
  z.object({
    type: z.literal("add-package"),
    package: generatedWorkPackageSchema.extend({
      tasks: z.array(incrementalPlanItemSchema).min(1).max(20),
    }),
  }),
  z.object({
    type: z.literal("replace-subgraph"),
    targetPackageLogicalIds: z.array(z.string().trim().min(1)).min(1).max(8),
    replacements: z.array(replacementPackageSchema).min(1).max(8),
  }),
]);

export const incrementalPlanSchema = z.object({
  decision: z.enum(["patch", "full-replan"]),
  reason: z.string().trim().min(1).max(2_000),
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(2_000),
  operations: z.array(incrementalOperationSchema).max(20),
  risks: z.array(z.string().trim().min(1).max(1_000)).max(20),
});

export type GeneratedPlan = z.infer<typeof generatedPlanSchema>;
export type GeneratedPlanItem = z.infer<typeof generatedPlanItemSchema>;
export type GeneratedWorkPackage = z.infer<typeof generatedWorkPackageSchema>;
export type IncrementalPlan = z.infer<typeof incrementalPlanSchema>;
type IncrementalPlanItem = z.infer<typeof incrementalPlanItemSchema>;

interface PlanMetadata {
  contextFiles: string[];
  contextFingerprint: string;
  createId: () => string;
  createdAt: string;
  model: string;
  planId: string;
  project: WorktreeContext;
}

interface FullPlanInput extends PlanMetadata {
  basePlan: PlanRecord | null;
  generated: GeneratedPlan;
  lockedPackageLogicalIds: Set<string>;
  nonReusablePackageLogicalIds: Set<string>;
  tasks: TaskItem[];
}

interface IncrementalPlanInput extends PlanMetadata {
  basePlan: PlanRecord;
  lockedPackageLogicalIds: Set<string>;
  newTasks: TaskItem[];
  patch: IncrementalPlan;
}

function normalizedTitle(value: string): string {
  return value.trim().toLocaleLowerCase();
}

function sourceTasks(tasks: TaskItem[]): PlanRecord["sourceTasks"] {
  return tasks.map(({ id, content, updatedAt }) => ({ id, content, updatedAt }));
}

function packageRequirements(workPackage: WorkPackage): string[] {
  return [...new Set(workPackage.tasks.flatMap((item) => item.requirementIds))];
}

function packageSources(workPackage: WorkPackage): string[] {
  return [...new Set(workPackage.tasks.flatMap((item) => item.sourceTaskIds))];
}

function existingRequirementsByKey(
  plan: PlanRecord | null,
): Map<string, PlanRequirement[]> {
  const result = new Map<string, PlanRequirement[]>();
  for (const requirement of plan?.requirements ?? []) {
    const key = `${requirement.sourceTaskId}\0${normalizedTitle(requirement.title)}`;
    const values = result.get(key) ?? [];
    values.push(requirement);
    result.set(key, values);
  }
  return result;
}

function materializeGeneratedItem(
  generated: GeneratedPlanItem | IncrementalPlanItem,
  requirements: Map<string, PlanRequirement>,
  reusableRequirements: Map<string, PlanRequirement[]>,
  createId: () => string,
  existing: PlanItem | null = null,
  preserveExistingCoverage = false,
): PlanItem {
  const preserved = "preserveRequirementIds" in generated
    ? generated.preserveRequirementIds
        .map((id) => requirements.get(id))
        .filter((item): item is PlanRequirement => item !== undefined)
    : [];
  const requirementIds = new Set([
    ...(preserveExistingCoverage ? existing?.requirementIds ?? [] : []),
    ...preserved.map((item) => item.id),
  ]);
  const sourceTaskIds = [...new Set([
    ...(preserveExistingCoverage ? existing?.sourceTaskIds ?? [] : []),
    ...generated.sourceTaskIds,
    ...preserved.map((item) => item.sourceTaskId),
  ])];

  for (const sourceTaskId of sourceTaskIds) {
    if ([...requirementIds].some((id) =>
      requirements.get(id)?.sourceTaskId === sourceTaskId
    )) {
      continue;
    }
    const key = `${sourceTaskId}\0${normalizedTitle(generated.title)}`;
    const reusable = reusableRequirements.get(key)?.shift();
    const requirement = reusable ?? {
      id: createId(),
      sourceTaskId,
      title: generated.title,
      description: generated.description,
    };
    requirements.set(requirement.id, requirement);
    requirementIds.add(requirement.id);
  }

  return {
    id: existing?.id ?? createId(),
    title: generated.title,
    description: generated.description,
    prompt: generated.prompt,
    acceptanceCriteria: generated.acceptanceCriteria,
    requirementIds: [...requirementIds],
    sourceTaskIds,
  };
}

function materializeGeneratedPackage(
  generated: GeneratedWorkPackage & { tasks: Array<GeneratedPlanItem | IncrementalPlanItem> },
  requirements: Map<string, PlanRequirement>,
  reusableRequirements: Map<string, PlanRequirement[]>,
  createId: () => string,
  existing: WorkPackage | null = null,
  preserveLogicalId: string | null = null,
): WorkPackage {
  const existingItems = new Map<string, PlanItem[]>();
  for (const item of existing?.tasks ?? []) {
    const key = normalizedTitle(item.title);
    const values = existingItems.get(key) ?? [];
    values.push(item);
    existingItems.set(key, values);
  }
  const tasks = generated.tasks.map((item) => {
    const existingItem = existingItems.get(normalizedTitle(item.title))?.shift() ?? null;
    return materializeGeneratedItem(
      item,
      requirements,
      reusableRequirements,
      createId,
      existingItem,
    );
  });
  const workPackage: WorkPackage = {
    ...generated,
    logicalId: preserveLogicalId ?? existing?.logicalId ?? createId(),
    requirementIds: [],
    sourceTaskIds: [],
    tasks,
  };
  workPackage.requirementIds = packageRequirements(workPackage);
  workPackage.sourceTaskIds = packageSources(workPackage);
  return workPackage;
}

function addSourceRequirementsToItem(
  item: PlanItem,
  taskIds: string[],
  requirements: Map<string, PlanRequirement>,
  taskContent: Map<string, string>,
  createId: () => string,
): PlanItem {
  const requirementIds = new Set(item.requirementIds);
  const sourceTaskIds = new Set(item.sourceTaskIds);
  for (const sourceTaskId of taskIds) {
    sourceTaskIds.add(sourceTaskId);
    if ([...requirementIds].some((id) =>
      requirements.get(id)?.sourceTaskId === sourceTaskId
    )) {
      continue;
    }
    const requirement: PlanRequirement = {
      id: createId(),
      sourceTaskId,
      title: item.title,
      description: taskContent.get(sourceTaskId) ?? item.description,
    };
    requirements.set(requirement.id, requirement);
    requirementIds.add(requirement.id);
  }
  return {
    ...item,
    requirementIds: [...requirementIds],
    sourceTaskIds: [...sourceTaskIds],
  };
}

export function materializeFullPlan({
  basePlan,
  contextFiles,
  contextFingerprint,
  createId,
  createdAt,
  generated,
  lockedPackageLogicalIds,
  model,
  nonReusablePackageLogicalIds,
  planId,
  project,
  tasks,
}: FullPlanInput): PlanRecord {
  const requirements = new Map<string, PlanRequirement>();
  const reusableRequirements = existingRequirementsByKey(basePlan);
  const existingById = new Map((basePlan?.packages ?? []).map((item) => [item.id, item]));
  const lockedPackages = (basePlan?.packages ?? []).filter((item) =>
    lockedPackageLogicalIds.has(item.logicalId)
  );
  for (const workPackage of lockedPackages) {
    for (const requirementId of workPackage.requirementIds) {
      const requirement = basePlan?.requirements.find((item) => item.id === requirementId);
      if (requirement) {
        requirements.set(requirement.id, requirement);
      }
    }
  }
  const lockedIds = new Set(lockedPackages.map((item) => item.id));
  const generatedPackages = generated.packages.map((item) => {
    if (lockedIds.has(item.id)) {
      throw new Error(`Codex attempted to replace locked package ${item.id}`);
    }
    const candidate = existingById.get(item.id) ?? null;
    const existing = candidate && !nonReusablePackageLogicalIds.has(candidate.logicalId)
      ? candidate
      : null;
    return materializeGeneratedPackage(
      item,
      requirements,
      reusableRequirements,
      createId,
      existing,
    );
  });
  const packages = [...lockedPackages, ...generatedPackages];
  const record: PlanRecord = {
    schemaVersion: 2,
    id: planId,
    parentPlanId: basePlan?.id ?? null,
    generationMode: "full",
    contextFingerprint,
    incrementalDepth: 0,
    repositoryId: project.repositoryId,
    worktreeId: project.worktreeId,
    worktreePath: project.root,
    repositoryHead: project.head,
    repositoryDirty: project.dirty,
    title: generated.title,
    summary: generated.summary,
    sourceTasks: sourceTasks(tasks),
    requirements: [...requirements.values()],
    contextFiles,
    packages,
    risks: generated.risks,
    model,
    createdAt,
  };
  validatePlanRecord(record);
  return record;
}

export function applyIncrementalPlan({
  basePlan,
  contextFiles,
  contextFingerprint,
  createId,
  createdAt,
  lockedPackageLogicalIds,
  model,
  newTasks,
  patch,
  planId,
  project,
}: IncrementalPlanInput): PlanRecord {
  if (patch.decision !== "patch") {
    throw new Error(patch.reason);
  }
  const requirements = new Map(basePlan.requirements.map((item) => [item.id, item]));
  const reusableRequirements = existingRequirementsByKey(basePlan);
  const taskContent = new Map(newTasks.map((item) => [item.id, item.content]));
  let packages = basePlan.packages.map((workPackage) => ({
    ...workPackage,
    requirementIds: [...workPackage.requirementIds],
    sourceTaskIds: [...workPackage.sourceTaskIds],
    tasks: workPackage.tasks.map((item) => ({
      ...item,
      requirementIds: [...item.requirementIds],
      sourceTaskIds: [...item.sourceTaskIds],
    })),
  }));

  const locatePackage = (logicalId: string): number => {
    const index = packages.findIndex((item) => item.logicalId === logicalId);
    if (index < 0) {
      throw new Error(`Incremental plan references unknown package ${logicalId}`);
    }
    return index;
  };
  const requireUnlocked = (logicalId: string): void => {
    if (lockedPackageLogicalIds.has(logicalId)) {
      throw new Error(`Incremental plan attempted to modify locked package ${logicalId}`);
    }
  };

  for (const operation of patch.operations) {
    if (operation.type === "add-package") {
      packages.push(materializeGeneratedPackage(
        operation.package,
        requirements,
        reusableRequirements,
        createId,
      ));
      continue;
    }
    if (operation.type === "replace-subgraph") {
      const targetIds = new Set(operation.targetPackageLogicalIds);
      for (const logicalId of targetIds) {
        requireUnlocked(logicalId);
        locatePackage(logicalId);
      }
      const affectedRequirementIds = new Set(
        packages
          .filter((item) => targetIds.has(item.logicalId))
          .flatMap((item) => item.requirementIds),
      );
      const preservedLogicalIds = new Set<string>();
      const replacements = operation.replacements.map((replacement) => {
        if (replacement.preserveLogicalId) {
          if (!targetIds.has(replacement.preserveLogicalId)) {
            throw new Error("A replacement package preserved an unrelated logical ID");
          }
          if (preservedLogicalIds.has(replacement.preserveLogicalId)) {
            throw new Error("A replacement package logical ID was reused twice");
          }
          preservedLogicalIds.add(replacement.preserveLogicalId);
        }
        const existing = replacement.preserveLogicalId
          ? packages[locatePackage(replacement.preserveLogicalId)] ?? null
          : null;
        return materializeGeneratedPackage(
          replacement.package,
          requirements,
          reusableRequirements,
          createId,
          existing,
          replacement.preserveLogicalId,
        );
      });
      const preservedRequirements = new Set(
        replacements.flatMap((item) => item.requirementIds),
      );
      if ([...affectedRequirementIds].some((id) => !preservedRequirements.has(id))) {
        throw new Error("Incremental subgraph replacement dropped an existing requirement");
      }
      packages = [
        ...packages.filter((item) => !targetIds.has(item.logicalId)),
        ...replacements,
      ];
      continue;
    }

    requireUnlocked(operation.targetPackageLogicalId);
    const packageIndex = locatePackage(operation.targetPackageLogicalId);
    const workPackage = packages[packageIndex]!;
    if (operation.type === "append-item") {
      const item = materializeGeneratedItem(
        operation.item,
        requirements,
        reusableRequirements,
        createId,
      );
      const updated = { ...workPackage, tasks: [...workPackage.tasks, item] };
      updated.requirementIds = packageRequirements(updated);
      updated.sourceTaskIds = packageSources(updated);
      packages[packageIndex] = updated;
      continue;
    }

    const taskIndex = workPackage.tasks.findIndex(
      (item) => item.id === operation.targetPlanItemId,
    );
    if (taskIndex < 0) {
      throw new Error("Incremental plan references an unknown planned task");
    }
    const tasks = [...workPackage.tasks];
    if (operation.type === "duplicate") {
      tasks[taskIndex] = addSourceRequirementsToItem(
        tasks[taskIndex]!,
        operation.sourceTaskIds,
        requirements,
        taskContent,
        createId,
      );
    } else {
      tasks[taskIndex] = materializeGeneratedItem(
        operation.item,
        requirements,
        reusableRequirements,
        createId,
        tasks[taskIndex]!,
        true,
      );
    }
    const updated = { ...workPackage, tasks };
    updated.requirementIds = packageRequirements(updated);
    updated.sourceTaskIds = packageSources(updated);
    packages[packageIndex] = updated;
  }

  const record: PlanRecord = {
    ...basePlan,
    id: planId,
    parentPlanId: basePlan.id,
    generationMode: "incremental",
    contextFingerprint,
    incrementalDepth: basePlan.incrementalDepth + 1,
    repositoryHead: project.head,
    repositoryDirty: project.dirty,
    title: patch.title,
    summary: patch.summary,
    sourceTasks: [...basePlan.sourceTasks, ...sourceTasks(newTasks)],
    requirements: [...requirements.values()],
    contextFiles,
    packages,
    risks: patch.risks,
    model,
    createdAt,
  };
  validatePlanRecord(record);
  return record;
}

export function validatePlanRecord(plan: PlanRecord): void {
  if (plan.packages.length === 0) {
    throw new Error("A plan must contain at least one work package");
  }
  if (plan.packages.length > MAX_PLAN_PACKAGES) {
    throw new Error(`A plan cannot contain more than ${MAX_PLAN_PACKAGES} work packages`);
  }
  const sourceIds = new Set(plan.sourceTasks.map((item) => item.id));
  const requirements = new Map(plan.requirements.map((item) => [item.id, item]));
  if (requirements.size !== plan.requirements.length) {
    throw new Error("A plan contains duplicate requirement IDs");
  }
  if (plan.requirements.some((item) => !sourceIds.has(item.sourceTaskId))) {
    throw new Error("A plan requirement references an unknown Inbox input");
  }
  const packageIds = new Set(plan.packages.map((item) => item.id));
  const logicalIds = new Set(plan.packages.map((item) => item.logicalId));
  if (packageIds.size !== plan.packages.length || logicalIds.size !== plan.packages.length) {
    throw new Error("A plan contains duplicate work package IDs");
  }
  const planItemIds = new Set<string>();
  const coveredRequirements = new Set<string>();
  for (const workPackage of plan.packages) {
    if (workPackage.tasks.length > MAX_PACKAGE_TASKS) {
      throw new Error(
        `Work package ${workPackage.id} cannot contain more than ${MAX_PACKAGE_TASKS} planned tasks`,
      );
    }
    if (workPackage.dependsOn.includes(workPackage.id)) {
      throw new Error(`Work package ${workPackage.id} depends on itself`);
    }
    if (workPackage.dependsOn.some((id) => !packageIds.has(id))) {
      throw new Error(`Work package ${workPackage.id} references an unknown dependency`);
    }
    const itemRequirementIds = new Set(
      workPackage.tasks.flatMap((item) => item.requirementIds),
    );
    const itemSourceIds = new Set(workPackage.tasks.flatMap((item) => item.sourceTaskIds));
    if (
      workPackage.requirementIds.some((id) => !itemRequirementIds.has(id)) ||
      [...itemRequirementIds].some((id) => !workPackage.requirementIds.includes(id))
    ) {
      throw new Error(`Work package ${workPackage.id} requirement IDs do not match its tasks`);
    }
    if (
      workPackage.sourceTaskIds.some((id) => !itemSourceIds.has(id)) ||
      [...itemSourceIds].some((id) => !workPackage.sourceTaskIds.includes(id))
    ) {
      throw new Error(`Work package ${workPackage.id} source IDs do not match its tasks`);
    }
    for (const item of workPackage.tasks) {
      if (planItemIds.has(item.id)) {
        throw new Error("A plan contains duplicate planned task IDs");
      }
      planItemIds.add(item.id);
      const requirementSourceIds = new Set(
        item.requirementIds.map((id) => requirements.get(id)?.sourceTaskId),
      );
      if (
        item.requirementIds.some((id) => !requirements.has(id)) ||
        item.sourceTaskIds.some((id) => !requirementSourceIds.has(id)) ||
        [...requirementSourceIds].some((id) => id && !item.sourceTaskIds.includes(id))
      ) {
        throw new Error(`Planned task ${item.id} has inconsistent requirement coverage`);
      }
      item.requirementIds.forEach((id) => coveredRequirements.add(id));
    }
  }
  if (
    [...sourceIds].some((id) =>
      !plan.requirements.some((requirement) => requirement.sourceTaskId === id)
    )
  ) {
    throw new Error("Codex returned a plan whose source input IDs do not match the Inbox");
  }
  if (plan.requirements.some((item) => !coveredRequirements.has(item.id))) {
    throw new Error("A plan does not cover every Inbox requirement");
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const byId = new Map(plan.packages.map((item) => [item.id, item]));
  const visit = (id: string): void => {
    if (visiting.has(id)) {
      throw new Error("A plan contains a cyclic work package dependency graph");
    }
    if (visited.has(id)) {
      return;
    }
    visiting.add(id);
    for (const dependency of byId.get(id)?.dependsOn ?? []) {
      visit(dependency);
    }
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of packageIds) {
    visit(id);
  }
}
