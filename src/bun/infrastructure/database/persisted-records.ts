import { z } from "zod";
import type {
  ConsultationRecord,
  DispatchRecord,
  DispatchRevisionContext,
  DispatchReview,
  PlanRecord,
  ReviewCriterionVerdict,
  ReviewGapKind,
} from "../../../shared/contracts";
import { deriveReviewRecommendation } from "../../../shared/contracts";
import { MAX_CONSULTATION_TURNS } from "../../../shared/contracts/consultation";
import { MAX_DISPATCH_REVIEW_CRITERIA } from "../../../shared/contracts/dispatch";
import type { RepositoryContextSnapshot } from "../../../shared/contracts";

export { MAX_CONSULTATION_TURNS } from "../../../shared/contracts/consultation";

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
  generationMode: z.enum(["full", "incremental", "manual"]).optional(),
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

const dispatchProblemSchema = z.object({
  stage: z.enum([
    "startup",
    "execution",
    "validation",
    "review",
    "merge",
    "recovery",
  ]),
  code: z.string().trim().min(1).max(120),
  source: z.enum(["user", "git", "codex", "environment", "backlogsmith"]),
  certainty: z.enum(["confirmed", "uncertain"]),
  message: z.string().trim().min(1).max(4_000),
  technicalDetail: z.string().max(8_000).nullable(),
  occurredAt: z.string(),
});

const dispatchTaskResultSchema = z.object({
  planItemIndex: z.number().int().nonnegative(),
  implementation: z.enum(["completed", "partial", "not_started", "unknown"]),
  verification: z.enum(["passed", "failed", "not_run", "manual_required"]),
  evidence: z.array(z.string().max(2_000)).max(20),
  gaps: z.array(z.string().max(2_000)).max(20),
});

const dispatchReviewSchema = z.object({
  status: z.enum(["running", "completed", "failed", "accepted"]),
  requestedAt: z.string(),
  completedAt: z.string().nullable(),
  acceptedAt: z.string().nullable(),
  threadId: z.string().nullable(),
  model: z.string().nullable(),
  summary: z.string().max(8_000).nullable(),
  recommendation: z.enum(["approve", "changes_required", "manual_review"]).nullable(),
  criteria: z.array(z.object({
    criterionId: z.string().min(1).max(256),
    source: z.enum(["package", "revision"]).default("package"),
    planItemIndex: z.number().int().nonnegative(),
    planItemTitle: z.string().max(1_000),
    criterion: z.string().max(2_000),
    verdict: z.enum(["passed", "partial", "failed", "not_verified"]),
    evidence: z.array(z.string().max(2_000)).max(20),
    gap: z.string().max(2_000).nullable(),
    gapKind: z.enum(["implementation", "verification"]).nullable().optional(),
    manualVerification: z.object({
      evidence: z.string().trim().min(1).max(2_000),
      verifiedAt: z.string(),
      verdict: z.enum(["passed", "failed"]),
    }).nullable().optional(),
  })).max(MAX_DISPATCH_REVIEW_CRITERIA),
  changedFiles: z.array(z.string().max(2_000)).max(500),
  validation: z.array(z.string().max(2_000)).max(100),
  gaps: z.array(z.string().max(2_000)).max(100),
  risks: z.array(z.string().max(2_000)).max(100),
  worktreeFingerprint: z.string().nullable(),
  acceptedWorktreeFingerprint: z.string().nullable().optional(),
  error: z.string().max(4_000).nullable(),
});

const dispatchFeedbackSchema = z.object({
  id: z.string().uuid(),
  content: z.string().trim().min(1).max(20_000),
  requestedAt: z.string(),
});

const mergePreparationSchema = z.object({
  baseHead: z.string().regex(/^[0-9a-f]{6,64}$/i),
  packageHead: z.string().regex(/^[0-9a-f]{6,64}$/i),
  mergeBase: z.string().regex(/^[0-9a-f]{6,64}$/i),
  checkedAt: z.string(),
  conflicts: z.array(z.object({
    path: z.string().min(1).max(2_000),
    kind: z.string().min(1).max(120),
    baseDiff: z.string().max(16_000),
    packageDiff: z.string().max(16_000),
    conflictDiff: z.string().max(16_000),
  })).max(50),
  truncated: z.boolean(),
});

const dispatchRevisionContextSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("implementation") }),
  z.object({ kind: z.literal("user-change") }),
  z.object({
    kind: z.literal("conflict-resolution"),
    preparation: mergePreparationSchema,
  }),
]);

const dispatchRevisionSchema = z.object({
  number: z.number().int().positive(),
  repositoryHead: z.string().optional(),
  context: dispatchRevisionContextSchema.optional(),
  mergePreparation: mergePreparationSchema.nullable().optional(),
  feedback: z.array(dispatchFeedbackSchema).max(100),
  startedAt: z.string(),
  completedAt: z.string(),
  threadId: z.string().nullable(),
  turnId: z.string().nullable(),
  model: z.string().nullable(),
  reasoningEffort: z.string().nullable().optional(),
  status: dispatchStatusSchema,
  agentOutcome: z.enum(["succeeded", "blocked", "failed"]).nullable(),
  taskResults: z.array(dispatchTaskResultSchema).max(500).optional(),
  problem: dispatchProblemSchema.nullable().optional(),
  finalResponse: z.string().nullable(),
  validation: z.array(z.string()),
  risks: z.array(z.string()),
  review: dispatchReviewSchema.nullable(),
  error: z.string().nullable(),
});

const dispatchActivitySchema = z.object({
  id: z.string().min(1).max(500),
  revisionNumber: z.number().int().positive(),
  kind: z.enum(["analysis", "command", "file-change", "plan", "tool"]),
  status: z.enum(["running", "completed", "failed"]),
  title: z.string().min(1).max(240),
  detail: z.string().max(1_000).nullable(),
  startedAt: z.string(),
  completedAt: z.string().nullable(),
});

const dispatchRecordSchema = z.object({
  schemaVersion: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
    z.literal(6),
  ]).default(1),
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
  revisionNumber: z.number().int().positive().optional(),
  revisionStartedAt: z.string().optional(),
  revisionContext: dispatchRevisionContextSchema.optional(),
  revisionFeedback: z.array(dispatchFeedbackSchema).max(100).optional(),
  pendingFeedback: z.array(dispatchFeedbackSchema).max(100).optional(),
  revisions: z.array(dispatchRevisionSchema).optional(),
  activity: z.array(dispatchActivitySchema).max(80).optional(),
  threadId: z.string().nullable(),
  threadPresentationRevision: z.number().int().positive().nullable().optional(),
  turnId: z.string().nullable(),
  model: z.string().nullable(),
  reasoningEffort: z.string().nullable().optional(),
  status: dispatchStatusSchema,
  agentOutcome: z.enum(["succeeded", "blocked", "failed"]).nullable().default(null),
  taskResults: z.array(dispatchTaskResultSchema).max(500).optional(),
  problem: dispatchProblemSchema.nullable().optional(),
  finalResponse: z.string().nullable(),
  validation: z.array(z.string()).default([]),
  risks: z.array(z.string()).default([]),
  reviewRequired: z.boolean().optional(),
  review: dispatchReviewSchema.nullable().optional(),
  error: z.string().nullable(),
  mergeStatus: z.enum(["unavailable", "ready", "blocked", "merged"]),
  mergeDetail: z.string(),
  mergePreparation: mergePreparationSchema.nullable().optional(),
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

const consultationResponseSchema = z.object({
  answer: z.string().trim().min(1).max(12_000),
  evidence: z.array(z.object({
    path: z.string().trim().min(1).max(1_000),
    detail: z.string().trim().min(1).max(2_000),
  })).max(30),
  options: z.array(z.object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(4_000),
    tradeoffs: z.string().trim().min(1).max(4_000),
  })).max(12),
  recommendation: z.string().trim().min(1).max(8_000),
  openQuestions: z.array(z.string().trim().min(1).max(2_000)).max(20),
  proposedTasks: z.array(z.object({
    title: z.string().trim().min(1).max(200),
    details: z.string().trim().min(1).max(8_000),
  })).max(20),
});

const consultationStatusSchema = z.enum([
  "starting",
  "running",
  "completed",
  "failed",
  "interrupted",
]);

const consultationRecordSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().uuid(),
  repositoryId: z.string().uuid(),
  worktreeId: z.string().uuid(),
  worktreePath: z.string().min(1),
  repositoryHead: z.string(),
  repositoryDirty: z.boolean(),
  contextFingerprint: z.string(),
  scope: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("project") }),
    z.object({
      kind: z.literal("package"),
      dispatchId: z.string().uuid(),
      packageTitle: z.string().trim().min(1).max(1_000),
    }),
  ]),
  title: z.string().trim().min(1).max(200),
  threadId: z.string().nullable(),
  model: z.string().nullable(),
  status: consultationStatusSchema,
  turns: z.array(z.object({
    id: z.string().uuid(),
    question: z.string().trim().min(1).max(20_000),
    status: consultationStatusSchema,
    response: consultationResponseSchema.nullable(),
    codexTurnId: z.string().nullable(),
    model: z.string().nullable(),
    error: z.string().max(4_000).nullable(),
    createdAt: z.string(),
    completedAt: z.string().nullable(),
  })).min(1).max(MAX_CONSULTATION_TURNS),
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

function legacyGapKind(
  verdict: ReviewCriterionVerdict,
  gap: string | null,
): ReviewGapKind | null {
  if (verdict === "not_verified") {
    return "verification";
  }
  if (!gap) {
    return null;
  }
  if (
    /\b(?:unverified|unconfirmed|not verified|not performed|not run|no .*?(?:verification|runtime|run-time|rendered|visual|interaction|snapshot|test execution)|could not .*?verif(?:y|ied|ication)|unable to .*?verif(?:y|ied|ication))\b/i.test(
      gap,
    )
  ) {
    return "verification";
  }
  return "implementation";
}

function hydrateReview(
  review: z.infer<typeof dispatchReviewSchema>,
): DispatchReview {
  const criteria = review.criteria.map((criterion) => {
    const gapKind = criterion.gapKind ?? legacyGapKind(
      criterion.verdict,
      criterion.gap,
    );
    return {
      ...criterion,
      verdict: gapKind === "verification"
        ? "not_verified" as const
        : gapKind === "implementation" && criterion.verdict === "passed"
          ? "partial" as const
        : criterion.verdict,
      gapKind,
      manualVerification: criterion.manualVerification ?? null,
    };
  });
  return {
    ...review,
    acceptedWorktreeFingerprint: review.acceptedWorktreeFingerprint ?? null,
    recommendation: review.status === "completed"
      ? deriveReviewRecommendation(criteria, review.risks)
      : review.recommendation,
    criteria,
  };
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

function legacyConflictResolutionContext(
  parsed: z.infer<typeof dispatchRecordSchema>,
): DispatchRevisionContext | null {
  const feedback = [
    ...(parsed.revisionFeedback ?? []),
    ...(parsed.pendingFeedback ?? []),
  ];
  if (!feedback.some((item) =>
    item.content.includes("The managed worktree is prepared with Git conflict markers.")
  )) {
    return null;
  }
  const preparation = [...(parsed.revisions ?? [])]
    .reverse()
    .find((revision) => revision.mergePreparation)?.mergePreparation;
  if (!preparation || parsed.repositoryHead !== preparation.baseHead) {
    return null;
  }
  return { kind: "conflict-resolution", preparation };
}

export function parseStoredDispatch(value: string): DispatchRecord {
  const parsed = dispatchRecordSchema.parse(parseJson(value, "dispatch"));
  const review = parsed.review ? hydrateReview(parsed.review) : null;
  const revisions = (parsed.revisions ?? []).map((revision) => ({
    ...revision,
    repositoryHead: revision.repositoryHead ?? parsed.repositoryHead,
    context: revision.context ?? {
      kind: revision.number > 1 ? "user-change" as const : "implementation" as const,
    },
    mergePreparation: revision.mergePreparation ?? null,
    reasoningEffort: revision.reasoningEffort ?? null,
    taskResults: revision.taskResults ?? [],
    problem: revision.problem ?? null,
    review: revision.review ? hydrateReview(revision.review) : null,
  }));
  const revisionContext = parsed.revisionContext ??
    legacyConflictResolutionContext(parsed) ?? {
      kind: parsed.revisionNumber && parsed.revisionNumber > 1
        ? "user-change" as const
        : "implementation" as const,
    };
  return {
    ...parsed,
    schemaVersion: 6,
    packageLogicalId: parsed.packageLogicalId ??
      `legacy:${parsed.planId}:${parsed.packageId}`,
    revisionNumber: parsed.revisionNumber ?? 1,
    revisionStartedAt: parsed.revisionStartedAt ?? parsed.createdAt,
    revisionContext,
    revisionFeedback: parsed.revisionFeedback ?? [],
    pendingFeedback: parsed.pendingFeedback ?? [],
    revisions,
    activity: parsed.activity ?? [],
    threadPresentationRevision: parsed.threadPresentationRevision ?? null,
    reasoningEffort: parsed.reasoningEffort ?? null,
    taskResults: parsed.taskResults ?? [],
    problem: parsed.problem ?? (parsed.error
      ? {
          stage: parsed.review?.error
            ? "review" as const
            : parsed.mergeStatus === "blocked"
              ? "merge" as const
              : parsed.status === "starting"
                ? "startup" as const
                : "execution" as const,
          code: "legacy_error",
          source: "backlogsmith" as const,
          certainty: parsed.status === "interrupted" && parsed.turnId === null
            ? "uncertain" as const
            : "confirmed" as const,
          message: parsed.error.slice(0, 4_000),
          technicalDetail: null,
          occurredAt: parsed.updatedAt,
        }
      : null),
    reviewRequired: parsed.reviewRequired ?? parsed.schemaVersion >= 3,
    review,
    mergePreparation: parsed.mergePreparation ?? null,
  } as DispatchRecord;
}

export function parseStoredConsultation(value: string): ConsultationRecord {
  return consultationRecordSchema.parse(
    parseJson(value, "consultation"),
  ) as ConsultationRecord;
}

export function parseStoredRepositoryContext(value: string): RepositoryContextSnapshot {
  return repositoryContextSchema.parse(
    parseJson(value, "repository context"),
  ) as RepositoryContextSnapshot;
}
