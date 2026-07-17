import { z } from "zod";
import type { DispatchRecord, PlanRecord } from "../shared/rpc";
import type { RepositoryContextSnapshot } from "./repository-context";

const planSourceTaskSchema = z.object({
  id: z.string().uuid(),
  content: z.string(),
  updatedAt: z.string(),
});

const planItemSchema = z.object({
  id: z.string().optional(),
  title: z.string(),
  description: z.string(),
  prompt: z.string(),
  acceptanceCriteria: z.array(z.string()),
  requirementIds: z.array(z.string()).optional(),
  sourceTaskIds: z.array(z.string().uuid()),
});

const workPackageSchema = z.object({
  id: z.string(),
  logicalId: z.string().optional(),
  title: z.string(),
  summary: z.string(),
  commitMessage: z.string(),
  executionMode: z.enum(["sequential", "parallel"]),
  dependsOn: z.array(z.string()),
  requirementIds: z.array(z.string()).optional(),
  sourceTaskIds: z.array(z.string().uuid()),
  likelyFiles: z.array(z.string()),
  tasks: z.array(planItemSchema),
});

const planRequirementSchema = z.object({
  id: z.string(),
  sourceTaskId: z.string().uuid(),
  title: z.string(),
  description: z.string(),
});

const planRecordSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2)]).default(1),
  id: z.string().uuid(),
  parentPlanId: z.string().uuid().nullable().optional(),
  generationMode: z.enum(["full", "incremental"]).optional(),
  contextFingerprint: z.string().optional(),
  incrementalDepth: z.number().int().nonnegative().optional(),
  repositoryId: z.string().uuid(),
  worktreeId: z.string().uuid(),
  worktreePath: z.string(),
  repositoryHead: z.string(),
  repositoryDirty: z.boolean(),
  title: z.string(),
  summary: z.string(),
  sourceTasks: z.array(planSourceTaskSchema),
  requirements: z.array(planRequirementSchema).optional(),
  contextFiles: z.array(z.string()),
  packages: z.array(workPackageSchema),
  risks: z.array(z.string()),
  model: z.string(),
  createdAt: z.string(),
});

const repositoryContextSchema = z.object({
  project: z.object({
    name: z.string(),
    branch: z.string(),
    head: z.string(),
    dirty: z.boolean(),
  }),
  topLevelEntries: z.array(z.string()),
  trackedPaths: z.array(z.string()).default([]),
  workingTreeChanges: z.array(z.string()),
  recentCommits: z.array(z.string()),
  files: z.array(z.object({
    path: z.string(),
    content: z.string(),
    truncated: z.boolean(),
  })),
  warnings: z.array(z.string()),
});

const dispatchStatusSchema = z.enum([
  "starting",
  "running",
  "cancelling",
  "cancelled",
  "completed",
  "blocked",
  "failed",
  "interrupted",
]);

const dispatchRecordSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  id: z.string().uuid(),
  providerId: z.string().min(1).default("codex"),
  repositoryId: z.string().uuid(),
  baseWorktreeId: z.string().uuid(),
  worktreeId: z.string().uuid(),
  worktreePath: z.string(),
  branch: z.string(),
  planId: z.string().uuid(),
  planTitle: z.string(),
  packageId: z.string(),
  packageLogicalId: z.string().optional(),
  packageTitle: z.string(),
  repositoryHead: z.string(),
  items: z.array(z.object({
    planItemIndex: z.number().int().nonnegative(),
    title: z.string(),
    prompt: z.string(),
    acceptanceCriteria: z.array(z.string()),
  })),
  threadId: z.string().nullable(),
  turnId: z.string().nullable(),
  model: z.string().nullable(),
  status: dispatchStatusSchema,
  agentOutcome: z.enum(["succeeded", "blocked", "failed"]).nullable().default(null),
  finalResponse: z.string().nullable(),
  validation: z.array(z.string()).default([]),
  risks: z.array(z.string()).default([]),
  error: z.string().nullable(),
  mergeStatus: z.enum(["unavailable", "ready", "blocked", "merged"]),
  mergeDetail: z.string(),
  mergedAt: z.string().nullable(),
  mergeCommit: z.string().nullable(),
  transitions: z.array(z.object({
    status: dispatchStatusSchema,
    at: z.string(),
    initiator: z.enum(["user", "agent", "codex", "backlogsmith", "recovery"]),
    detail: z.string().nullable(),
  })).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});

function parseJson(value: string, recordType: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch (error) {
    throw new Error(`Stored ${recordType} JSON is invalid`, { cause: error });
  }
}

export function parseStoredPlan(value: string): PlanRecord {
  const parsed = planRecordSchema.parse(parseJson(value, "plan"));
  const requirements = parsed.requirements ?? parsed.sourceTasks.map((source) => ({
    id: `legacy:${source.id}`,
    sourceTaskId: source.id,
    title: source.content.slice(0, 160),
    description: source.content,
  }));
  const requirementIdsBySource = new Map<string, string[]>();
  for (const requirement of requirements) {
    const ids = requirementIdsBySource.get(requirement.sourceTaskId) ?? [];
    ids.push(requirement.id);
    requirementIdsBySource.set(requirement.sourceTaskId, ids);
  }
  const packages = parsed.packages.map((workPackage) => {
    const logicalId = workPackage.logicalId ?? `legacy:${parsed.id}:${workPackage.id}`;
    const tasks = workPackage.tasks.map((item, index) => ({
      ...item,
      id: item.id ?? `${logicalId}:task:${index}`,
      requirementIds: item.requirementIds ??
        item.sourceTaskIds.flatMap((sourceId) => requirementIdsBySource.get(sourceId) ?? []),
    }));
    return {
      ...workPackage,
      logicalId,
      requirementIds: workPackage.requirementIds ??
        [...new Set(tasks.flatMap((item) => item.requirementIds))],
      tasks,
    };
  });
  return {
    ...parsed,
    schemaVersion: 2,
    parentPlanId: parsed.parentPlanId ?? null,
    generationMode: parsed.generationMode ?? "full",
    contextFingerprint: parsed.contextFingerprint ?? "",
    incrementalDepth: parsed.incrementalDepth ?? 0,
    requirements,
    packages,
  } as PlanRecord;
}

export function parseStoredDispatch(value: string): DispatchRecord {
  const parsed = dispatchRecordSchema.parse(parseJson(value, "dispatch"));
  return {
    ...parsed,
    packageLogicalId: parsed.packageLogicalId ??
      `legacy:${parsed.planId}:${parsed.packageId}`,
  } as DispatchRecord;
}

export function parseStoredRepositoryContext(value: string): RepositoryContextSnapshot {
  return repositoryContextSchema.parse(
    parseJson(value, "repository context"),
  ) as RepositoryContextSnapshot;
}
