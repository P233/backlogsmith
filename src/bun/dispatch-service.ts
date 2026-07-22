import { z } from "zod";
import type {
  AgentOutcome,
  DispatchActivityEvent,
  DispatchFeedback,
  DispatchProblem,
  DispatchRecord,
  DispatchRevision,
  DispatchRevisionContext,
  DispatchReview,
  DispatchReviewCriterion,
  DispatchStatus,
  DispatchTaskResult,
  DispatchTransition,
  ExecutionModelOption,
  MergePreparation,
  MergeStatus,
  PlanRecord,
  ReviewCriterionVerdict,
  ReviewGapKind,
  ReviewRecommendation,
  WorkPackage,
  WorktreeContext,
  WorkspaceSnapshot,
} from "../shared/rpc";
import {
  deriveDispatchRecovery,
  deriveReviewRecommendation,
  isDispatchRetryable,
  settleDispatchActivity,
} from "../shared/rpc";
import type { AppStore } from "./app-store";
import {
  dispatchCriterionDefinitions,
  MAX_DISPATCH_FEEDBACK_CHARACTERS,
  MAX_DISPATCH_REVIEW_CRITERIA,
} from "./dispatch-review-criteria";
import type { RegisteredProject } from "./project-registry-service";
import {
  collectRepositoryContext,
  type RepositoryContextSnapshot,
} from "./repository-context";
import { createWorkspaceSnapshot } from "./workspace-snapshot";
import { isPlanCurrent } from "./plan-eligibility";

const startDispatchSchema = z.object({
  planId: z.string().uuid(),
  packageId: z.string().trim().min(1).max(64),
  model: z.string().trim().min(1).max(256),
  reasoningEffort: z.string().trim().min(1).max(64),
});
const dispatchMutationSchema = z.object({ dispatchId: z.string().uuid() });
const ACTIVE_DISPATCH_STATUSES = new Set<DispatchStatus>([
  "starting",
  "running",
  "cancelling",
]);
const requestChangesSchema = dispatchMutationSchema.extend({
  content: z.string().trim().max(20_000),
});
const setCriterionVerificationSchema = dispatchMutationSchema.extend({
  criterionId: z.string().trim().min(1).max(256),
  evidence: z.string().trim().max(2_000),
  verdict: z.enum(["passed", "failed"]).nullable(),
}).refine(
  (value) => value.verdict === null || value.evidence.length > 0,
  { message: "Describe what you verified", path: ["evidence"] },
);

export interface DispatchExecutorInput {
  model: string;
  reasoningEffort: string;
  onActivity: (activity: DispatchActivityUpdate) => void;
  project: WorktreeContext;
  plan: PlanRecord;
  workPackage: WorkPackage;
}

export interface DispatchRevisionExecutorInput {
  onActivity: (activity: DispatchActivityUpdate) => void;
  dispatch: DispatchRecord;
  feedback: DispatchFeedback[];
}

export interface DispatchExecution {
  threadId: string;
  turnId: string;
  model: string;
  completion: Promise<DispatchCompletion>;
}

export interface DispatchActivityUpdate {
  at: string;
  detail: string | null;
  id: string;
  kind: DispatchActivityEvent["kind"];
  status: DispatchActivityEvent["status"];
  title: string;
}

export interface DispatchCompletion {
  outcome: AgentOutcome;
  summary: string;
  validation: string[];
  risks: string[];
  taskResults: DispatchTaskResult[];
}

export interface DispatchExecutor {
  readonly providerId: string;
  beginShutdown(): void;
  listModels?(): Promise<ExecutionModelOption[]>;
  prepare?(model: string, reasoningEffort: string): Promise<void>;
  start(input: DispatchExecutorInput): Promise<DispatchExecution>;
  revise?(input: DispatchRevisionExecutorInput): Promise<DispatchExecution>;
  prepareThreadForViewing?(dispatch: DispatchRecord): Promise<void>;
  cancel?(threadId: string, turnId: string): Promise<void>;
}

export class DispatchStartUncertainError extends Error {
  constructor(
    readonly threadId: string,
    message: string,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = "DispatchStartUncertainError";
  }
}

export interface ReviewCriterionResult {
  criterionId: string;
  verdict: ReviewCriterionVerdict;
  evidence: string[];
  gap: string | null;
  gapKind: ReviewGapKind | null;
}

export interface DispatchReviewCompletion {
  summary: string;
  recommendation: ReviewRecommendation;
  criteria: ReviewCriterionResult[];
  changedFiles: string[];
  validation: string[];
  gaps: string[];
  risks: string[];
}

export interface DispatchReviewExecution {
  threadId: string;
  model: string;
  completion: Promise<DispatchReviewCompletion>;
}

export interface DispatchReviewerInput {
  dispatch: DispatchRecord;
}

export interface DispatchReviewer {
  beginShutdown(): void;
  start(input: DispatchReviewerInput): Promise<DispatchReviewExecution>;
}

export interface DispatchWorktreeManager {
  create(
    base: RegisteredProject,
    plan: PlanRecord,
    workPackage: WorkPackage,
    dispatchId: string,
  ): Promise<{ branch: string; registered: RegisteredProject }>;
  discard(
    base: RegisteredProject,
    managed: { branch: string; registered: RegisteredProject },
  ): Promise<void>;
  cleanupPersisted(dispatch: DispatchRecord): Promise<void>;
  evaluate(dispatch: DispatchRecord): Promise<{ detail: string; status: MergeStatus }>;
  prepareMerge(dispatch: DispatchRecord): Promise<{
    detail: string;
    preparation?: Omit<MergePreparation, "checkedAt">;
    status: MergeStatus;
  }>;
  hasReviewableChanges(
    dispatch: Pick<DispatchRecord, "worktreeId">,
  ): Promise<boolean>;
  hasUnresolvedConflicts(
    dispatch: Pick<DispatchRecord, "worktreeId">,
  ): Promise<boolean>;
  stageResolvedConflicts(
    dispatch: Pick<DispatchRecord, "worktreeId">,
    preparation: MergePreparation,
  ): Promise<void>;
  discardGeneratedArtifacts(dispatch: DispatchRecord): Promise<string[]>;
  beginConflictResolution(
    dispatch: DispatchRecord,
    preparation: MergePreparation,
  ): Promise<void>;
  restoreConflictResolution(dispatch: DispatchRecord, packageHead: string): Promise<void>;
  finalize(
    dispatch: DispatchRecord,
    commitMessage: string,
    expectedFingerprint: string,
  ): Promise<{
    acceptedWorktreeFingerprint?: string;
    detail: string;
    preparation?: Omit<MergePreparation, "checkedAt">;
    status: MergeStatus;
  }>;
  reviewFingerprint(dispatch: DispatchRecord): Promise<string>;
  merge(dispatch: DispatchRecord, preparation?: MergePreparation): Promise<string>;
}

interface DispatchServiceDependencies {
  collectContext?: (project: WorktreeContext) => Promise<RepositoryContextSnapshot>;
  createId?: () => string;
  now?: () => Date;
}

interface RevisionStartOptions {
  allowEmptyFeedback?: boolean;
  allowAcceptedReview?: boolean;
  repositoryHead?: string;
  revisionContext?: DispatchRevisionContext;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function dispatchProblem(
  stage: DispatchProblem["stage"],
  code: string,
  source: DispatchProblem["source"],
  certainty: DispatchProblem["certainty"],
  message: string,
  occurredAt: string,
  technicalDetail: string | null = null,
): DispatchProblem {
  return {
    stage,
    code,
    source,
    certainty,
    message: message.slice(0, 4_000),
    technicalDetail: technicalDetail?.slice(0, 4_000) ?? null,
    occurredAt,
  };
}

function normalizeTaskResults(
  items: DispatchRecord["items"],
  response: DispatchCompletion,
): {
  problem: { code: string; message: string } | null;
  taskResults: DispatchTaskResult[];
} {
  const validIndexes = new Set(items.map((item) => item.planItemIndex));
  const byIndex = new Map<number, DispatchTaskResult>();
  let invalidReport = false;
  for (const result of response.taskResults) {
    if (!validIndexes.has(result.planItemIndex) || byIndex.has(result.planItemIndex)) {
      invalidReport = true;
      continue;
    }
    byIndex.set(result.planItemIndex, {
      ...result,
      evidence: result.evidence.map((item) => item.slice(0, 2_000)).slice(0, 20),
      gaps: result.gaps.map((item) => item.slice(0, 2_000)).slice(0, 20),
    });
  }
  const taskResults = items.map((item) => byIndex.get(item.planItemIndex) ?? {
    planItemIndex: item.planItemIndex,
    implementation: "unknown" as const,
    verification: "not_run" as const,
    evidence: [],
    gaps: ["The coding agent did not report a result for this task"],
  });
  if (response.outcome !== "succeeded") {
    return { problem: null, taskResults };
  }
  if (invalidReport || byIndex.size !== items.length) {
    return {
      problem: {
        code: "incomplete_task_report",
        message: "Codex reported success without one valid result for every package task",
      },
      taskResults,
    };
  }
  const incomplete = taskResults.find((result) => result.implementation !== "completed");
  if (incomplete) {
    return {
      problem: {
        code: "incomplete_package",
        message: "Codex reported success while one or more package tasks remain incomplete",
      },
      taskResults,
    };
  }
  const unverified = taskResults.find((result) =>
    result.verification === "failed" || result.verification === "not_run"
  );
  if (unverified) {
    return {
      problem: {
        code: "validation_incomplete",
        message: "Codex reported success while required automated validation failed or was not run",
      },
      taskResults,
    };
  }
  return { problem: null, taskResults };
}

function contextMatches(stored: unknown, current: RepositoryContextSnapshot): boolean {
  return JSON.stringify(stored) === JSON.stringify(current);
}

function requiresPersistedStartCleanup(dispatch: DispatchRecord): boolean {
  const initialStartWithoutTurn =
    dispatch.revisionNumber === 1 &&
    dispatch.turnId === null;
  return (
    initialStartWithoutTurn &&
    (
      (
        (dispatch.status === "starting" || dispatch.status === "interrupted")
      ) ||
      (
        dispatch.threadId === null &&
        dispatch.status === "failed" &&
        dispatch.mergeStatus === "blocked"
      )
    )
  );
}

function uniqueFeedback(...groups: DispatchFeedback[][]): DispatchFeedback[] {
  return [...new Map(
    groups.flat().map((feedback) => [feedback.id, feedback]),
  ).values()];
}

function transition(
  dispatch: DispatchRecord,
  status: DispatchStatus,
  at: string,
  initiator: DispatchTransition["initiator"],
  detail: string | null = null,
): DispatchRecord {
  return {
    ...dispatch,
    status,
    updatedAt: at,
    transitions: [...dispatch.transitions, { status, at, initiator, detail }],
  };
}

export class DispatchService {
  private readonly activeDispatches = new Map<string, DispatchRecord>();
  private readonly activeStarts = new Map<string, Promise<WorkspaceSnapshot>>();
  private readonly activeObservers = new Set<Promise<void>>();
  private readonly activeMutations = new Set<Promise<void>>();
  private readonly activeMergesByBase = new Map<string, Promise<void>>();
  private readonly activeConflictResolutions = new Map<string, Promise<void>>();
  private readonly activeReviewAcceptances = new Map<string, Promise<void>>();
  private readonly activeReviews = new Map<string, Promise<void>>();
  private readonly activeReviewStarts = new Map<string, Promise<void>>();
  private readonly activeRevisionStarts = new Map<string, Promise<void>>();
  private readonly activeThreadPresentations = new Map<string, Promise<void>>();
  private readonly collectContext: (project: WorktreeContext) => Promise<RepositoryContextSnapshot>;
  private readonly createId: () => string;
  private listener: (() => void) | null = null;
  private readonly now: () => Date;
  private shuttingDown = false;

  constructor(
    private readonly store: AppStore,
    private readonly executor: DispatchExecutor,
    private readonly reviewer: DispatchReviewer,
    private readonly worktrees: DispatchWorktreeManager,
    dependencies: DispatchServiceDependencies = {},
  ) {
    this.collectContext = dependencies.collectContext ?? collectRepositoryContext;
    this.createId = dependencies.createId ?? (() => crypto.randomUUID());
    this.now = dependencies.now ?? (() => new Date());
  }

  setListener(listener: () => void): void {
    this.listener = listener;
  }

  isActive(): boolean {
    return this.activeStarts.size > 0 ||
      this.activeDispatches.size > 0 ||
      this.activeObservers.size > 0 ||
      this.activeMutations.size > 0 ||
      this.activeReviewStarts.size > 0 ||
      this.activeReviews.size > 0 ||
      this.activeRevisionStarts.size > 0 ||
      this.activeThreadPresentations.size > 0;
  }

  activeReviewCount(): number {
    return new Set([
      ...this.activeReviewStarts.keys(),
      ...this.activeReviews.keys(),
    ]).size;
  }

  async listExecutionModels(): Promise<ExecutionModelOption[]> {
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    if (!this.executor.listModels) {
      throw new Error("The selected coding agent does not expose its model catalog");
    }
    return await this.executor.listModels();
  }

  assertPackagePresentationIdle(dispatchId: string): void {
    if (this.activeThreadPresentations.has(dispatchId)) {
      throw new Error(
        "Wait for the readable package report to finish before starting a discussion",
      );
    }
  }

  recoverInterrupted(): number {
    const timestamp = this.now().toISOString();
    return this.store.interruptActiveDispatches(
      timestamp,
      "The previous BacklogSmith session ended before the coding agent reported completion",
    ) + this.store.interruptRunningReviews(
      timestamp,
      "The previous BacklogSmith session ended before the independent review completed",
    );
  }

  async recoverRetainedStarts(): Promise<void> {
    await this.cleanupRetainedStarts(
      this.store.listStartupCleanupDispatches(),
      new Set(),
    );
  }

  async prepareForShutdown(stopExecutor: () => Promise<void>): Promise<void> {
    this.shuttingDown = true;
    this.executor.beginShutdown();
    this.reviewer.beginShutdown();
    const currentSessionDispatchIds = new Set(this.activeDispatches.keys());
    let stopError: unknown;
    try {
      await stopExecutor();
    } catch (error) {
      stopError = error;
    } finally {
      await Promise.allSettled([...this.activeStarts.values()]);
      this.store.interruptActiveDispatches(
        this.now().toISOString(),
        "BacklogSmith closed before the coding agent reported completion",
      );
      await Promise.allSettled([
        ...this.activeObservers,
        ...this.activeMutations,
        ...this.activeReviewStarts.values(),
        ...this.activeReviews.values(),
        ...this.activeThreadPresentations.values(),
      ]);
      if (!stopError) {
        await this.cleanupRetainedStarts(
          this.store.listStartupCleanupDispatches(),
          currentSessionDispatchIds,
        );
      }
      this.store.interruptRunningReviews(
        this.now().toISOString(),
        "BacklogSmith closed before the independent review completed",
      );
      this.activeDispatches.clear();
    }
    if (stopError) {
      throw stopError;
    }
  }

  async start(registered: RegisteredProject, input: unknown): Promise<WorkspaceSnapshot> {
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const parsed = startDispatchSchema.parse(input);
    const stored = this.store.getPlan(parsed.planId, registered.selected.worktreeId);
    const packageLogicalId = stored?.plan.packages.find(
      (item) => item.id === parsed.packageId,
    )?.logicalId;
    const key = packageLogicalId
      ? `${registered.selected.repositoryId}:${packageLogicalId}`
      : `${parsed.planId}:${parsed.packageId}`;
    if (this.activeStarts.has(key)) {
      throw new Error("This work package is already starting");
    }
    const run = this.executeStart(
      registered,
      parsed.planId,
      parsed.packageId,
      parsed.model,
      parsed.reasoningEffort,
    ).finally(() => {
      this.activeStarts.delete(key);
    });
    this.activeStarts.set(key, run);
    return await run;
  }

  async cancel(input: unknown): Promise<void> {
    const { dispatchId } = dispatchMutationSchema.parse(input);
    const active = this.activeDispatches.get(dispatchId);
    if (!active || active.status !== "running") {
      throw new Error("The selected coding-agent dispatch is not running");
    }
    if (!active.threadId || !active.turnId || !this.executor.cancel) {
      throw new Error("The active coding agent does not support cancellation");
    }
    const cancelling = transition(
      active,
      "cancelling",
      this.now().toISOString(),
      "user",
      "User requested cancellation",
    );
    this.store.updateDispatch(cancelling);
    this.activeDispatches.set(dispatchId, cancelling);
    this.publish();
    try {
      await this.executor.cancel(active.threadId, active.turnId);
    } catch (error) {
      const latest = this.store.getDispatch(dispatchId);
      if (!latest || latest.status !== "cancelling") {
        return;
      }
      const detail = `Cancellation request failed: ${errorMessage(error).slice(0, 2_000)}`;
      const running = transition(
        latest,
        "running",
        this.now().toISOString(),
        "backlogsmith",
        detail,
      );
      this.store.updateDispatch(running);
      this.activeDispatches.set(dispatchId, running);
      this.publish();
      throw error;
    }
  }

  async merge(input: unknown): Promise<void> {
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const { dispatchId } = dispatchMutationSchema.parse(input);
    await this.runBaseMergeOperation(dispatchId, () => this.executeMerge(dispatchId));
  }

  async review(input: unknown): Promise<void> {
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const { dispatchId } = dispatchMutationSchema.parse(input);
    await this.startReview(dispatchId);
  }

  async acceptReview(input: unknown): Promise<void> {
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const { dispatchId } = dispatchMutationSchema.parse(input);
    await this.runReviewAcceptance(dispatchId, false);
  }

  async acceptAndMerge(input: unknown): Promise<void> {
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const { dispatchId } = dispatchMutationSchema.parse(input);
    await this.runReviewAcceptance(dispatchId, true);
  }

  async resolveConflicts(input: unknown): Promise<void> {
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const { dispatchId } = dispatchMutationSchema.parse(input);
    if (this.activeConflictResolutions.has(dispatchId)) {
      throw new Error("The selected merge conflicts are already being resolved");
    }
    if (
      this.activeReviewStarts.has(dispatchId) ||
      this.activeReviews.has(dispatchId) ||
      this.activeReviewAcceptances.has(dispatchId) ||
      this.activeRevisionStarts.has(dispatchId)
    ) {
      throw new Error("Wait for the active package operation to finish");
    }
    const operation = this.runBaseMergeOperation(
      dispatchId,
      () => this.executeResolveConflicts(dispatchId),
    );
    this.activeConflictResolutions.set(dispatchId, operation);
    try {
      await operation;
    } finally {
      this.activeConflictResolutions.delete(dispatchId);
    }
  }

  private async runReviewAcceptance(
    dispatchId: string,
    mergeAfterAcceptance: boolean,
  ): Promise<void> {
    if (this.activeReviewAcceptances.has(dispatchId)) {
      throw new Error("The selected review is already being accepted");
    }
    if (this.activeReviewStarts.has(dispatchId) || this.activeReviews.has(dispatchId)) {
      throw new Error("The independent review is still running");
    }
    if (this.activeRevisionStarts.has(dispatchId)) {
      throw new Error("The requested package changes are starting");
    }
    const operation = this.runBaseMergeOperation(dispatchId, async () => {
      await this.executeAcceptReview(dispatchId);
      const accepted = this.store.getDispatch(dispatchId);
      if (
        mergeAfterAcceptance &&
        accepted?.review?.status === "accepted" &&
        accepted.mergeStatus === "ready"
      ) {
        await this.executeMerge(dispatchId, true);
      }
    });
    this.activeReviewAcceptances.set(dispatchId, operation);
    try {
      await operation;
    } finally {
      this.activeReviewAcceptances.delete(dispatchId);
    }
  }

  private async runBaseMergeOperation(
    dispatchId: string,
    action: () => Promise<void>,
  ): Promise<void> {
    const dispatch = this.store.getDispatch(dispatchId);
    if (!dispatch) {
      throw new Error("The selected dispatch no longer exists");
    }
    const mergeKey = dispatch.baseWorktreeId;
    if (this.activeMergesByBase.has(mergeKey)) {
      throw new Error("Another package is already being merged into this base worktree");
    }
    const operation = Promise.resolve().then(action);
    this.activeMergesByBase.set(mergeKey, operation);
    this.activeMutations.add(operation);
    try {
      await operation;
    } finally {
      this.activeMutations.delete(operation);
      this.activeMergesByBase.delete(mergeKey);
    }
  }

  async requestChanges(input: unknown): Promise<void> {
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const parsed = requestChangesSchema.parse(input);
    await this.activeThreadPresentations.get(parsed.dispatchId)?.catch(() => undefined);
    if (this.activeConflictResolutions.has(parsed.dispatchId)) {
      throw new Error("The selected merge conflicts are being prepared for resolution");
    }
    if (this.activeReviewAcceptances.has(parsed.dispatchId)) {
      throw new Error("The selected review is already being accepted");
    }
    if (this.activeRevisionStarts.has(parsed.dispatchId)) {
      throw new Error("The requested package changes are already starting");
    }
    const dispatch = this.store.getDispatch(parsed.dispatchId);
    if (!dispatch) {
      throw new Error("The selected dispatch no longer exists");
    }
    if (
      dispatch.mergedAt !== null ||
      dispatch.mergeCommit !== null ||
      dispatch.review?.status === "accepted"
    ) {
      throw new Error("Committed or merged packages cannot be revised in place");
    }
    if (!dispatch.threadId || !this.executor.revise) {
      throw new Error("The selected coding agent cannot continue this package");
    }
    if (
      dispatch.status !== "starting" &&
      dispatch.status !== "running" &&
      dispatch.status !== "completed" &&
      dispatch.status !== "blocked" &&
      dispatch.status !== "failed" &&
      dispatch.status !== "cancelled" &&
      dispatch.status !== "interrupted"
    ) {
      throw new Error("Only an active or resumable package can receive requested changes");
    }
    const content = parsed.content.trim();
    if (!content && dispatch.pendingFeedback.length === 0) {
      throw new Error("Describe the package changes to request");
    }
    if (content && dispatch.pendingFeedback.length >= 100) {
      throw new Error("Apply the queued package changes before adding more feedback");
    }
    const existingCriteria = dispatchCriterionDefinitions(dispatch).length +
      dispatch.pendingFeedback.length;
    if (content && existingCriteria >= MAX_DISPATCH_REVIEW_CRITERIA) {
      throw new Error(
        `A package review supports at most ${MAX_DISPATCH_REVIEW_CRITERIA} acceptance criteria`,
      );
    }
    const feedbackCharacters = [...new Map(
      [
        ...dispatch.revisions.flatMap((revision) => revision.feedback),
        ...dispatch.revisionFeedback,
        ...dispatch.pendingFeedback,
      ].map((feedback) => [feedback.id, feedback]),
    ).values()].reduce((total, item) => total + item.content.length, 0);
    if (
      content &&
      feedbackCharacters + content.length > MAX_DISPATCH_FEEDBACK_CHARACTERS
    ) {
      throw new Error(
        `Package change requests support at most ${MAX_DISPATCH_FEEDBACK_CHARACTERS.toLocaleString()} characters in total`,
      );
    }
    const requestedAt = this.now().toISOString();
    const pendingFeedback = content
      ? [
          ...dispatch.pendingFeedback,
          {
            id: this.createId(),
            content,
            requestedAt,
          },
        ]
      : dispatch.pendingFeedback;
    const queued: DispatchRecord = {
      ...dispatch,
      pendingFeedback,
      mergeStatus: "unavailable",
      mergeDetail: "Requested changes are queued for the next package revision",
      mergePreparation: null,
      updatedAt: requestedAt,
    };
    this.store.updateDispatch(queued);
    if (this.activeDispatches.has(queued.id)) {
      this.activeDispatches.set(queued.id, queued);
    }
    this.publish();
    if (
      (
        queued.status === "completed" ||
        queued.status === "blocked" ||
        queued.status === "failed" ||
        queued.status === "cancelled" ||
        queued.status === "interrupted"
      ) &&
      !this.activeReviewStarts.has(queued.id) &&
      !this.activeReviews.has(queued.id) &&
      queued.review?.status !== "running"
    ) {
      await this.startRevision(queued.id, {
        revisionContext:
          dispatch.revisionContext.kind === "conflict-resolution" &&
            dispatch.status !== "completed"
            ? dispatch.revisionContext
            : { kind: "user-change" },
      });
    }
  }

  async continuePackage(input: unknown): Promise<void> {
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const { dispatchId } = dispatchMutationSchema.parse(input);
    await this.activeThreadPresentations.get(dispatchId)?.catch(() => undefined);
    const dispatch = this.store.getDispatch(dispatchId);
    if (!dispatch) {
      throw new Error("The selected dispatch no longer exists");
    }
    if (deriveDispatchRecovery(dispatch).kind !== "continue_package") {
      throw new Error("This package is not ready to continue");
    }
    await this.startRevision(dispatchId, {
      allowEmptyFeedback: true,
      revisionContext: dispatch.revisionContext.kind === "conflict-resolution"
        ? dispatch.revisionContext
        : { kind: "implementation" },
    });
  }

  setCriterionVerification(input: unknown): void {
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const parsed = setCriterionVerificationSchema.parse(input);
    if (
      this.activeReviewStarts.has(parsed.dispatchId) ||
      this.activeReviews.has(parsed.dispatchId) ||
      this.activeReviewAcceptances.has(parsed.dispatchId) ||
      this.activeRevisionStarts.has(parsed.dispatchId) ||
      this.activeThreadPresentations.has(parsed.dispatchId)
    ) {
      throw new Error("Wait for the active package operation to finish");
    }
    const dispatch = this.store.getDispatch(parsed.dispatchId);
    if (!dispatch?.review || dispatch.review.status !== "completed") {
      throw new Error("Complete the independent review before recording manual evidence");
    }
    if (
      dispatch.mergedAt !== null ||
      dispatch.mergeCommit !== null ||
      dispatch.pendingFeedback.length > 0
    ) {
      throw new Error("Manual evidence cannot change this package review");
    }
    const criterion = dispatch.review.criteria.find(
      (item) => item.criterionId === parsed.criterionId,
    );
    if (!criterion) {
      throw new Error("The selected acceptance criterion no longer exists");
    }
    if (criterion.gapKind !== "verification" && criterion.manualVerification === null) {
      throw new Error("Implementation gaps must be addressed through a package revision");
    }
    const criteria = dispatch.review.criteria.map((item) =>
      item.criterionId === parsed.criterionId
        ? {
            ...item,
            manualVerification: parsed.verdict === null
              ? null
              : {
                  evidence: parsed.evidence,
                  verifiedAt: this.now().toISOString(),
                  verdict: parsed.verdict,
                },
          }
        : item
    );
    const recommendation = deriveReviewRecommendation(
      criteria,
      dispatch.review.risks,
    );
    const updatedAt = this.now().toISOString();
    this.store.updateDispatch({
      ...dispatch,
      review: {
        ...dispatch.review,
        criteria,
        recommendation,
      },
      mergeStatus: "unavailable",
      mergeDetail: recommendation === "approve"
        ? "All acceptance criteria are verified; user acceptance is required"
        : recommendation === "manual_review"
          ? "Manual verification is still required"
          : "Independent review found implementation gaps",
      mergePreparation: null,
      updatedAt,
    });
    this.publish();
  }

  async prepareThreadForViewing(input: unknown): Promise<string> {
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const { dispatchId } = dispatchMutationSchema.parse(input);
    const initial = this.store.getDispatch(dispatchId);
    if (!initial?.threadId) {
      throw new Error("This dispatch does not have a coding-agent thread yet");
    }
    if (
      ACTIVE_DISPATCH_STATUSES.has(initial.status) ||
      this.activeDispatches.has(dispatchId) ||
      this.activeRevisionStarts.has(dispatchId)
    ) {
      throw new Error(
        "Wait for the active package turn to finish before opening it in Codex",
      );
    }
    if (
      !this.executor.prepareThreadForViewing ||
      initial.threadPresentationRevision === initial.revisionNumber
    ) {
      return initial.threadId;
    }
    const existing = this.activeThreadPresentations.get(dispatchId);
    if (existing) {
      await existing;
      return this.store.getDispatch(dispatchId)?.threadId ?? initial.threadId;
    }
    const operation = this.executePrepareThreadForViewing(dispatchId);
    this.activeThreadPresentations.set(dispatchId, operation);
    try {
      await operation;
    } finally {
      this.activeThreadPresentations.delete(dispatchId);
    }
    return this.store.getDispatch(dispatchId)?.threadId ?? initial.threadId;
  }

  private async executePrepareThreadForViewing(dispatchId: string): Promise<void> {
    const dispatch = this.store.getDispatch(dispatchId);
    if (!dispatch?.threadId || !this.executor.prepareThreadForViewing) {
      return;
    }
    if (
      dispatch.threadPresentationRevision === dispatch.revisionNumber ||
      ACTIVE_DISPATCH_STATUSES.has(dispatch.status) ||
      this.activeDispatches.has(dispatchId) ||
      this.activeRevisionStarts.has(dispatchId)
    ) {
      throw new Error(
        "Wait for the active package turn to finish before opening it in Codex",
      );
    }
    const revisionNumber = dispatch.revisionNumber;
    const threadId = dispatch.threadId;
    await this.executor.prepareThreadForViewing(dispatch);
    const current = this.store.getDispatch(dispatchId);
    if (
      !current ||
      current.threadId !== threadId ||
      current.revisionNumber !== revisionNumber
    ) {
      return;
    }
    this.store.updateDispatch({
      ...current,
      threadPresentationRevision: revisionNumber,
    });
  }

  private async executeMerge(
    dispatchId: string,
    useExistingPreparation = false,
  ): Promise<void> {
    let dispatch = this.store.getDispatch(dispatchId);
    if (!dispatch) {
      throw new Error("The selected dispatch no longer exists");
    }
    if (
      dispatch.reviewRequired &&
      dispatch.review?.status !== "accepted"
    ) {
      throw new Error("Accept the independent review before merging this package");
    }
    if (
      dispatch.reviewRequired &&
      dispatch.review?.acceptedWorktreeFingerprint
    ) {
      const currentFingerprint = await this.worktrees.reviewFingerprint(dispatch);
      if (currentFingerprint !== dispatch.review.acceptedWorktreeFingerprint) {
        const updatedAt = this.now().toISOString();
        this.store.updateDispatch({
          ...dispatch,
          mergeStatus: "blocked",
          mergeDetail:
            "The accepted package worktree changed; restore the accepted commit before merging",
          mergePreparation: null,
          problem: dispatchProblem(
            "merge",
            "accepted_worktree_changed",
            "git",
            "confirmed",
            "The accepted package worktree changed before merge",
            updatedAt,
          ),
          updatedAt,
        });
        this.publish();
        return;
      }
    } else if (dispatch.reviewRequired && dispatch.review) {
      const acceptedWorktreeFingerprint =
        await this.worktrees.reviewFingerprint(dispatch);
      dispatch = {
        ...dispatch,
        review: {
          ...dispatch.review,
          acceptedWorktreeFingerprint,
        },
      };
      this.store.updateDispatch(dispatch);
    }
    if (
      !useExistingPreparation ||
      !dispatch.mergePreparation ||
      dispatch.mergePreparation.conflicts.length > 0
    ) {
      dispatch = await this.prepareDispatchMerge(dispatch);
    }
    if (dispatch.mergeStatus !== "ready" || !dispatch.mergePreparation) {
      return;
    }
    let mergeCommit: string;
    try {
      mergeCommit = await this.worktrees.merge(dispatch, dispatch.mergePreparation);
    } catch (error) {
      if (!errorMessage(error).includes("merge preparation is stale")) {
        const refreshed = await this.prepareDispatchMerge(dispatch);
        if (
          refreshed.mergeStatus === "blocked" &&
          refreshed.mergePreparation?.conflicts.length
        ) {
          return;
        }
        throw error;
      }
      dispatch = await this.prepareDispatchMerge(dispatch);
      if (dispatch.mergeStatus !== "ready" || !dispatch.mergePreparation) {
        return;
      }
      mergeCommit = await this.worktrees.merge(dispatch, dispatch.mergePreparation);
    }
    const timestamp = this.now().toISOString();
    this.store.updateDispatch({
      ...dispatch,
      mergeStatus: "merged",
      mergeDetail: "Merged into the base worktree",
      problem: null,
      mergedAt: timestamp,
      mergeCommit,
      updatedAt: timestamp,
    });
    this.completeCoveredInputs(dispatch);
    this.publish();
  }

  private async prepareDispatchMerge(dispatch: DispatchRecord): Promise<DispatchRecord> {
    const result = await this.worktrees.prepareMerge(dispatch);
    const checkedAt = this.now().toISOString();
    const prepared: DispatchRecord = {
      ...dispatch,
      mergeStatus: result.status,
      mergeDetail: result.detail,
      mergePreparation: result.preparation
        ? { ...result.preparation, checkedAt }
        : null,
      problem: result.status === "blocked"
        ? dispatchProblem(
            "merge",
            result.preparation?.conflicts.length ? "merge_conflict" : "merge_blocked",
            "git",
            "confirmed",
            result.detail,
            checkedAt,
          )
        : dispatch.problem?.stage === "merge"
          ? null
          : dispatch.problem,
      updatedAt: checkedAt,
    };
    this.store.updateDispatch(prepared);
    this.publish();
    return prepared;
  }

  private async executeResolveConflicts(dispatchId: string): Promise<void> {
    const dispatch = this.store.getDispatch(dispatchId);
    const preparation = dispatch?.mergePreparation;
    if (
      !dispatch ||
      dispatch.review?.status !== "accepted" ||
      dispatch.mergeStatus !== "blocked" ||
      !preparation?.conflicts.length
    ) {
      throw new Error("Prepare an accepted merge conflict before resolving it");
    }
    if (!dispatch.threadId || !this.executor.revise) {
      throw new Error("The selected coding agent cannot resolve this package");
    }
    if (dispatch.pendingFeedback.length > 0) {
      throw new Error("Apply the queued package changes before resolving conflicts");
    }
    const requestedAt = this.now().toISOString();
    const conflictList = preparation.conflicts
      .map((conflict) => `- ${conflict.path} (${conflict.kind})`)
      .join("\n");
    const content = [
      `Resolve this package against base ${preparation.baseHead.slice(0, 12)}.`,
      "The managed worktree is prepared with Git conflict markers. Preserve both the current base behavior and the accepted package intent. Resolve only the overlapping integration decisions and run focused validation. Do not stage, commit, merge, or otherwise modify Git metadata; BacklogSmith will stage exactly the prepared conflict paths after this turn succeeds.",
      "Conflicts:",
      conflictList,
    ].join("\n\n").slice(0, 20_000);
    await this.worktrees.beginConflictResolution(dispatch, preparation);
    this.store.updateDispatch({
      ...dispatch,
      pendingFeedback: [{
        id: this.createId(),
        content,
        requestedAt,
      }],
      mergeStatus: "unavailable",
      mergeDetail: "Conflict resolution revision is starting",
      updatedAt: requestedAt,
    });
    this.publish();
    try {
      await this.startRevision(dispatchId, {
        allowAcceptedReview: true,
        repositoryHead: preparation.baseHead,
        revisionContext: { kind: "conflict-resolution", preparation },
      });
    } catch (error) {
      const restoreError = await this.worktrees
        .restoreConflictResolution(dispatch, preparation.packageHead)
        .then(() => null)
        .catch((cause: unknown) => errorMessage(cause));
      const updatedAt = this.now().toISOString();
      this.store.updateDispatch({
        ...dispatch,
        mergeStatus: "blocked",
        mergeDetail: restoreError
          ? `Conflict resolution could not start and the package worktree could not be restored: ${restoreError}`
          : `Conflict resolution could not start: ${errorMessage(error).slice(0, 2_000)}`,
        updatedAt,
      });
      this.publish();
      throw restoreError
        ? new Error(`${errorMessage(error)}; worktree restore also failed: ${restoreError}`)
        : error;
    }
  }

  private async executeStart(
    registered: RegisteredProject,
    planId: string,
    packageId: string,
    model: string,
    reasoningEffort: string,
  ): Promise<WorkspaceSnapshot> {
    const project = registered.selected;
    const stored = this.store.getPlan(planId, project.worktreeId);
    if (!stored) {
      throw new Error("The selected plan no longer exists in this base worktree");
    }
    if (!isPlanCurrent(stored.plan, this.store.listTasks(project.repositoryId), project)) {
      throw new Error("The Inbox or base worktree changed after this plan was generated");
    }
    const workPackage = stored.plan.packages.find((item) => item.id === packageId);
    if (!workPackage) {
      throw new Error("The selected work package no longer exists");
    }
    const mergedPackageLogicalIds = new Set(
      this.store
        .listRepositoryDispatchLifecycle(project.repositoryId)
        .filter((dispatch) => dispatch.mergedAt !== null)
        .map((dispatch) => dispatch.packageLogicalId),
    );
    const dependencies = workPackage.dependsOn.map((id) =>
      stored.plan.packages.find((item) => item.id === id)
    );
    if (
      dependencies.some((item) =>
        !item || !mergedPackageLogicalIds.has(item.logicalId)
      )
    ) {
      throw new Error("Merge this package's dependencies before dispatching it");
    }
    if (
      this.store
        .listRepositoryDispatchLifecycle(project.repositoryId)
        .some((dispatch) =>
          dispatch.packageLogicalId === workPackage.logicalId &&
          !isDispatchRetryable(dispatch)
        )
    ) {
      throw new Error("This work package has already been dispatched");
    }
    const currentContext = await this.collectContext(project);
    if (!contextMatches(stored.context, currentContext)) {
      throw new Error(
        "The repository context changed after this plan was generated; wait for a fresh plan",
      );
    }
    if (!isPlanCurrent(stored.plan, this.store.listTasks(project.repositoryId), project)) {
      throw new Error("The Inbox changed while this dispatch was being prepared");
    }
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    await this.executor.prepare?.(model, reasoningEffort);
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }

    const dispatchId = this.createId();
    const managed = await this.worktrees.create(
      registered,
      stored.plan,
      workPackage,
      dispatchId,
    );
    if (this.shuttingDown) {
      await this.worktrees.discard(registered, managed);
      throw new Error("BacklogSmith is shutting down");
    }
    const timestamp = this.now().toISOString();
    const starting: DispatchRecord = {
      schemaVersion: 6,
      id: dispatchId,
      providerId: this.executor.providerId,
      repositoryId: project.repositoryId,
      baseWorktreeId: project.worktreeId,
      worktreeId: managed.registered.selected.worktreeId,
      worktreePath: managed.registered.selected.root,
      branch: managed.branch,
      planId: stored.plan.id,
      planTitle: stored.plan.title,
      packageId: workPackage.id,
      packageLogicalId: workPackage.logicalId,
      packageTitle: workPackage.title,
      repositoryHead: project.head,
      items: workPackage.tasks.map((item, index) => ({
        planItemIndex: index,
        title: item.title,
        prompt: item.prompt,
        acceptanceCriteria: item.acceptanceCriteria,
      })),
      revisionNumber: 1,
      revisionStartedAt: timestamp,
      revisionContext: { kind: "implementation" },
      revisionFeedback: [],
      pendingFeedback: [],
      revisions: [],
      activity: [],
      threadId: null,
      threadPresentationRevision: null,
      turnId: null,
      model,
      reasoningEffort,
      status: "starting",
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
      transitions: [{
        status: "starting",
        at: timestamp,
        initiator: "user",
        detail: "User approved this work package and its managed worktree",
      }],
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    try {
      this.store.recordDispatch(starting);
    } catch (error) {
      const cleanupError = await this.worktrees
        .discard(registered, managed)
        .then(() => null)
        .catch((cause: unknown) => errorMessage(cause));
      throw new Error(
        cleanupError
          ? `${errorMessage(error)}; managed worktree cleanup also failed: ${cleanupError}`
          : errorMessage(error),
        { cause: error },
      );
    }
    this.activeDispatches.set(starting.id, starting);

    let execution: DispatchExecution;
    try {
      execution = await this.executor.start({
        model,
        reasoningEffort,
        onActivity: (activity) => {
          this.recordActivity(starting.id, 1, activity);
        },
        project: managed.registered.selected,
        plan: stored.plan,
        workPackage,
      });
    } catch (error) {
      if (error instanceof DispatchStartUncertainError) {
        const current = this.store.getDispatch(starting.id) ?? starting;
        const uncertain = {
          ...transition(
            current,
            "starting",
            this.now().toISOString(),
            "backlogsmith",
            "Codex may have started the managed-worktree turn, but its identity could not be confirmed",
          ),
          threadId: error.threadId,
          error: errorMessage(error).slice(0, 4_000),
          problem: dispatchProblem(
            "startup",
            "start_uncertain",
            "codex",
            "uncertain",
            "Codex may have started this package, but BacklogSmith could not confirm the turn",
            this.now().toISOString(),
            errorMessage(error),
          ),
          mergeDetail:
            "Codex start confirmation was lost; close BacklogSmith before retrying this package",
        };
        this.store.updateDispatch(uncertain);
        this.activeDispatches.set(uncertain.id, uncertain);
        this.publish();
        return createWorkspaceSnapshot(this.store, managed.registered.project, project);
      }
      const interrupted = this.shuttingDown;
      const cleanupError = await this.worktrees
        .cleanupPersisted(starting)
        .then(() => null)
        .catch((cause: unknown) => errorMessage(cause));
      const failureMessage = cleanupError
        ? `${errorMessage(error)}; managed worktree cleanup also failed: ${cleanupError}`
        : errorMessage(error);
      const current = this.store.getDispatch(starting.id) ?? starting;
      const failedAt = this.now().toISOString();
      const failed = {
        ...transition(
          current,
          interrupted ? "interrupted" : "failed",
          failedAt,
          interrupted ? "backlogsmith" : "agent",
          interrupted
            ? "BacklogSmith closed while the coding-agent turn was starting"
            : "The coding agent rejected the dispatch before the turn started",
        ),
        activity: settleDispatchActivity(
          current.activity,
          current.revisionNumber,
          "failed",
          failedAt,
        ),
        error: failureMessage.slice(0, 4_000),
        problem: dispatchProblem(
          "startup",
          cleanupError ? "startup_cleanup_failed" : "start_rejected",
          cleanupError ? "backlogsmith" : "codex",
          "confirmed",
          cleanupError
            ? "The coding agent failed to start and its managed worktree could not be cleaned up"
            : "The coding agent rejected the dispatch before the turn started",
          failedAt,
          failureMessage,
        ),
        mergeStatus: cleanupError ? "blocked" as const : starting.mergeStatus,
        mergeDetail: cleanupError
          ? "The coding agent failed to start; managed worktree cleanup will be retried on the next launch"
          : "The coding agent failed to start; its unused managed worktree was removed",
      };
      this.store.updateDispatch(failed);
      this.activeDispatches.delete(starting.id);
      this.publish();
      throw cleanupError
        ? new Error(failureMessage, { cause: error })
        : error;
    }
    const running: DispatchRecord = {
      ...transition(
        this.store.getDispatch(starting.id) ?? starting,
        "running",
        this.now().toISOString(),
        "agent",
        "The coding agent started the managed worktree turn",
      ),
      threadId: execution.threadId,
      turnId: execution.turnId,
      model: execution.model,
    };
    this.store.updateDispatch(running);
    this.activeDispatches.set(running.id, running);
    const observation = this.observeCompletion(running, execution.completion).catch((error: unknown) => {
      console.error("Failed to record Codex dispatch completion", error);
    });
    this.activeObservers.add(observation);
    void observation.finally(() => this.activeObservers.delete(observation));
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    return createWorkspaceSnapshot(this.store, managed.registered.project, project);
  }

  private async observeCompletion(
    dispatch: DispatchRecord,
    completion: Promise<DispatchCompletion>,
  ): Promise<void> {
    let nextAction: "review" | "revision" | null = null;
    try {
      const response = await completion;
      if (!this.shuttingDown) {
        let current = this.currentDispatch(dispatch);
        let wasCancelled = current.status === "cancelling";
        let preparationProblem: { code: string; message: string } | null = null;
        if (!wasCancelled && response.outcome === "succeeded") {
          if (current.revisionContext.kind === "conflict-resolution") {
            try {
              await this.worktrees.stageResolvedConflicts(
                current,
                current.revisionContext.preparation,
              );
            } catch (error) {
              preparationProblem = {
                code: "conflict_staging_failed",
                message:
                  `BacklogSmith could not stage the resolved conflicts: ${errorMessage(error)}`,
              };
            }
            current = this.currentDispatch(current);
            wasCancelled = current.status === "cancelling";
          }
          if (!preparationProblem && !wasCancelled) {
            try {
              const removed = await this.worktrees.discardGeneratedArtifacts(current);
              if (removed.length > 0) {
                this.recordActivity(current.id, current.revisionNumber, {
                  at: this.now().toISOString(),
                  detail: removed.join(", "),
                  id: `backlogsmith:discard-artifacts:${current.revisionNumber}`,
                  kind: "file-change",
                  status: "completed",
                  title: "Discarded generated agent metadata",
                });
              }
            } catch (error) {
              preparationProblem = {
                code: "artifact_cleanup_failed",
                message:
                  `BacklogSmith could not discard generated agent metadata: ${errorMessage(error)}`,
              };
            }
            current = this.currentDispatch(current);
            wasCancelled = current.status === "cancelling";
          }
        }
        let unresolvedConflicts = false;
        if (!preparationProblem && !wasCancelled && response.outcome === "succeeded") {
          unresolvedConflicts = await this.worktrees.hasUnresolvedConflicts(current);
          current = this.currentDispatch(current);
          wasCancelled = current.status === "cancelling";
        }
        let noReviewableChanges = false;
        if (!preparationProblem && !wasCancelled && response.outcome === "succeeded") {
          noReviewableChanges = !await this.worktrees.hasReviewableChanges(current);
          current = this.currentDispatch(current);
          wasCancelled = current.status === "cancelling";
        }
        const normalized = normalizeTaskResults(current.items, response);
        const completionEvidenceProblem = wasCancelled
          ? null
          : preparationProblem ?? (unresolvedConflicts
            ? {
                code: "unresolved_conflicts",
                message: "Codex reported success but Git still has unresolved merge conflicts",
              }
            : noReviewableChanges
              ? {
                  code: "no_reviewable_changes",
                  message: "Codex reported success but the package worktree has no changes",
                }
              : normalized.problem);
        const effectiveOutcome = completionEvidenceProblem
          ? "failed"
          : response.outcome;
        const completedAt = this.now().toISOString();
        const problem = wasCancelled || effectiveOutcome === "succeeded"
          ? null
          : completionEvidenceProblem
            ? dispatchProblem(
                completionEvidenceProblem.code === "incomplete_package" ||
                    completionEvidenceProblem.code === "incomplete_task_report"
                  ? "execution"
                  : "validation",
                completionEvidenceProblem.code,
                "backlogsmith",
                "confirmed",
                completionEvidenceProblem.message,
                completedAt,
              )
            : response.outcome === "blocked"
              ? dispatchProblem(
                  "execution",
                  "agent_blocked",
                  "environment",
                  "confirmed",
                  response.summary,
                  completedAt,
                )
              : dispatchProblem(
                  normalized.taskResults.some((result) => result.verification === "failed")
                    ? "validation"
                    : "execution",
                  "agent_failed",
                  "codex",
                  "confirmed",
                  response.summary,
                  completedAt,
                );
        const resultStatus = wasCancelled
          ? "cancelled"
          : effectiveOutcome === "succeeded"
            ? "completed"
            : effectiveOutcome;
        const retryFeedback = current.revisionNumber > 1 &&
            (wasCancelled || effectiveOutcome !== "succeeded")
          ? current.revisionFeedback
          : [];
        const completed: DispatchRecord = {
          ...transition(
            current,
            resultStatus,
            completedAt,
            "agent",
            wasCancelled
              ? "The coding agent ended the turn after cancellation"
              : effectiveOutcome === "succeeded"
                ? "The coding agent completed the approved work package"
                : problem?.message ??
                  `The coding agent reported a ${effectiveOutcome} outcome`,
          ),
          activity: settleDispatchActivity(
            current.activity,
            current.revisionNumber,
            resultStatus === "completed" ? "completed" : "failed",
            completedAt,
          ),
          agentOutcome: wasCancelled ? null : effectiveOutcome,
          taskResults: normalized.taskResults,
          problem,
          finalResponse: wasCancelled ? null : response.summary.slice(0, 8_000),
          validation: wasCancelled
            ? []
            : response.validation.map((item) => item.slice(0, 1_000)).slice(0, 20),
          risks: wasCancelled
            ? []
            : response.risks.map((item) => item.slice(0, 1_000)).slice(0, 20),
          error: !wasCancelled
            ? problem?.message ??
              (effectiveOutcome === "failed"
                ? response.summary.slice(0, 4_000)
                : null)
            : null,
          pendingFeedback: uniqueFeedback(
            retryFeedback,
            current.pendingFeedback,
          ),
        };
        const hasPendingFeedback = completed.pendingFeedback.length > 0;
        const shouldStartRevision = !wasCancelled &&
          effectiveOutcome === "succeeded" &&
          hasPendingFeedback;
        const persisted = hasPendingFeedback
          ? {
              ...completed,
              mergeStatus: "unavailable" as const,
              mergeDetail: shouldStartRevision
                ? "Requested changes are ready to start in the next revision"
                : "Requested changes are preserved and ready to retry",
            }
          : !wasCancelled && effectiveOutcome === "succeeded"
            ? {
                ...completed,
                mergeStatus: "unavailable" as const,
                mergeDetail: "Independent acceptance review is starting",
              }
            : !wasCancelled
              ? {
                  ...completed,
                  mergeStatus: "blocked" as const,
                  mergeDetail: effectiveOutcome === "blocked"
                    ? "The coding agent reported blockers; no commit was created"
                    : "The coding agent reported failure; no commit was created",
                }
              : completed;
        this.store.updateDispatch(persisted);
        nextAction = shouldStartRevision
          ? "revision"
          : !wasCancelled && effectiveOutcome === "succeeded"
            ? "review"
            : null;
      }
    } catch (error) {
      if (!this.shuttingDown) {
        const current = this.currentDispatch(dispatch);
        const wasCancelled = current.status === "cancelling";
        const failedAt = this.now().toISOString();
        this.store.updateDispatch({
          ...transition(
            current,
            wasCancelled ? "cancelled" : "failed",
            failedAt,
            "agent",
            wasCancelled
              ? "The coding agent interrupted the turn"
              : "The coding agent reported a failed turn",
          ),
          activity: settleDispatchActivity(
            current.activity,
            current.revisionNumber,
            "failed",
            failedAt,
          ),
          error: wasCancelled ? null : errorMessage(error).slice(0, 4_000),
          problem: wasCancelled
            ? null
            : dispatchProblem(
                "execution",
                errorMessage(error).includes("invalid structured dispatch result")
                  ? "invalid_agent_result"
                  : "turn_failed",
                "codex",
                "confirmed",
                errorMessage(error),
                failedAt,
              ),
          pendingFeedback: current.revisionNumber > 1
            ? uniqueFeedback(current.revisionFeedback, current.pendingFeedback)
            : current.pendingFeedback,
        });
      }
    } finally {
      this.activeDispatches.delete(dispatch.id);
      if (!this.shuttingDown) {
        this.publish();
        try {
          if (nextAction === "revision") {
            await this.startRevision(dispatch.id);
          } else if (nextAction === "review") {
            await this.startReview(dispatch.id);
          }
        } catch (error) {
          console.error("Failed to start the next dispatch stage", error);
        }
      }
    }
  }

  private async cleanupRetainedStarts(
    dispatches: Iterable<DispatchRecord>,
    stoppedUnconfirmedDispatchIds: ReadonlySet<string>,
  ): Promise<void> {
    for (const candidate of dispatches) {
      const dispatch = this.store.getDispatch(candidate.id);
      if (!dispatch) {
        continue;
      }
      const timestamp = this.now().toISOString();
      if (
        dispatch.status === "interrupted" &&
        dispatch.turnId === null &&
        !stoppedUnconfirmedDispatchIds.has(dispatch.id)
      ) {
        this.store.updateDispatch({
          ...dispatch,
          problem: dispatchProblem(
            "recovery",
            "turn_reconciliation_required",
            "backlogsmith",
            "uncertain",
            "The previous session ended before the coding turn could be reconciled",
            timestamp,
          ),
          mergeStatus: "blocked",
          mergeDetail:
            "The previous session ended before the coding turn could be reconciled; its managed worktree was retained for inspection",
          updatedAt: timestamp,
        });
        this.publish();
        continue;
      }
      if (!requiresPersistedStartCleanup(dispatch)) {
        continue;
      }
      try {
        await this.worktrees.cleanupPersisted(dispatch);
      } catch (error) {
        const unconfirmed = dispatch.threadId !== null;
        this.store.updateDispatch({
          ...dispatch,
          error:
            `Managed worktree startup cleanup failed: ${errorMessage(error)}`.slice(0, 4_000),
          problem: dispatchProblem(
            "recovery",
            "startup_cleanup_failed",
            "backlogsmith",
            "confirmed",
            "Managed worktree startup cleanup failed",
            timestamp,
            errorMessage(error),
          ),
          mergeStatus: "blocked",
          mergeDetail: unconfirmed
            ? "The unconfirmed coding turn is stopped, but managed worktree cleanup will be retried on the next launch"
            : "The coding agent did not start, but managed worktree cleanup will be retried on the next launch",
          updatedAt: timestamp,
        });
        this.publish();
        continue;
      }
      const cleaned = dispatch.status === "failed"
        ? {
            ...dispatch,
            problem: dispatchProblem(
              "startup",
              "start_rejected",
              "codex",
              "confirmed",
              "The coding agent did not start; the unused worktree was removed",
              timestamp,
              dispatch.error,
            ),
            mergeStatus: "unavailable" as const,
            mergeDetail:
              "Startup cleanup completed and the package can be retried",
            updatedAt: timestamp,
          }
        : {
            ...transition(
              dispatch,
              "failed",
              timestamp,
              "recovery",
              "Stopped the unconfirmed coding turn and removed its unchanged managed worktree",
            ),
            error: "Codex start could not be confirmed",
            problem: dispatchProblem(
              "recovery",
              "unconfirmed_start_stopped",
              "backlogsmith",
              "confirmed",
              "The unconfirmed coding turn was stopped and its unchanged worktree was removed",
              timestamp,
            ),
            mergeStatus: "unavailable" as const,
            mergeDetail:
              "The unconfirmed coding turn was stopped and its unchanged managed worktree was removed",
          };
      this.store.updateDispatch(cleaned);
      this.activeDispatches.delete(dispatch.id);
      this.publish();
    }
  }

  private async startRevision(
    dispatchId: string,
    options: RevisionStartOptions = {},
  ): Promise<void> {
    if (this.activeRevisionStarts.has(dispatchId)) {
      throw new Error("The requested package changes are already starting");
    }
    if (this.activeReviewStarts.has(dispatchId) || this.activeReviews.has(dispatchId)) {
      throw new Error("The independent review is still running");
    }
    const operation = this.executeStartRevision(dispatchId, options);
    this.activeRevisionStarts.set(dispatchId, operation);
    this.activeMutations.add(operation);
    try {
      await operation;
    } finally {
      this.activeMutations.delete(operation);
      this.activeRevisionStarts.delete(dispatchId);
    }
  }

  private async executeStartRevision(
    dispatchId: string,
    options: RevisionStartOptions,
  ): Promise<void> {
    const dispatch = this.store.getDispatch(dispatchId);
    if (!dispatch) {
      throw new Error("The selected dispatch no longer exists");
    }
    if (!this.executor.revise || !dispatch.threadId) {
      throw new Error("The selected coding agent cannot continue this package");
    }
    if (
      dispatch.status !== "completed" &&
      dispatch.status !== "blocked" &&
      dispatch.status !== "failed" &&
      dispatch.status !== "cancelled" &&
      dispatch.status !== "interrupted"
    ) {
      throw new Error("Wait for the current package turn to finish");
    }
    if (dispatch.pendingFeedback.length === 0 && !options.allowEmptyFeedback) {
      throw new Error("There are no queued package changes");
    }
    if (
      dispatch.mergedAt !== null ||
      dispatch.mergeCommit !== null ||
      (dispatch.review?.status === "accepted" && !options.allowAcceptedReview)
    ) {
      throw new Error("Committed or merged packages cannot be revised in place");
    }
    const feedback = dispatch.pendingFeedback;
    const startedAt = this.now().toISOString();
    const archivedRevision = this.archiveRevision(dispatch);
    const starting = transition(
      {
        ...dispatch,
        revisionNumber: dispatch.revisionNumber + 1,
        revisionStartedAt: startedAt,
        revisionContext: options.revisionContext ?? { kind: "user-change" },
        revisionFeedback: feedback,
        pendingFeedback: [],
        revisions: [...dispatch.revisions, archivedRevision],
        repositoryHead: options.repositoryHead ?? dispatch.repositoryHead,
        turnId: null,
        agentOutcome: null,
        taskResults: [],
        problem: null,
        finalResponse: null,
        validation: [],
        risks: [],
        review: null,
        error: null,
        mergeStatus: "unavailable",
        mergeDetail: `Package revision ${dispatch.revisionNumber + 1} is starting`,
        mergePreparation: null,
      },
      "starting",
      startedAt,
      "user",
      options.allowEmptyFeedback
        ? `User continued package revision ${dispatch.revisionNumber + 1} in the existing worktree`
        : `User requested package revision ${dispatch.revisionNumber + 1}`,
    );
    this.store.updateDispatch(starting);
    this.activeDispatches.set(dispatchId, starting);
    this.publish();

    let execution: DispatchExecution;
    try {
      execution = await this.executor.revise({
        onActivity: (activity) => {
          this.recordActivity(dispatchId, starting.revisionNumber, activity);
        },
        dispatch: starting,
        feedback,
      });
      if (execution.threadId !== dispatch.threadId) {
        throw new Error("The coding agent continued the package in an unexpected thread");
      }
    } catch (error) {
      if (error instanceof DispatchStartUncertainError) {
        const current = this.store.getDispatch(dispatchId) ?? starting;
        const uncertain = {
          ...transition(
            current,
            "starting",
            this.now().toISOString(),
            "backlogsmith",
            "Codex may have started the package revision, but its identity could not be confirmed",
          ),
          threadId: error.threadId,
          error: errorMessage(error).slice(0, 4_000),
          problem: dispatchProblem(
            "startup",
            "revision_start_uncertain",
            "codex",
            "uncertain",
            "Codex may have started this package revision, but BacklogSmith could not confirm the turn",
            this.now().toISOString(),
            errorMessage(error),
          ),
          mergeStatus: "unavailable" as const,
          mergeDetail:
            "Revision start confirmation was lost; close BacklogSmith before retrying this package",
        };
        this.store.updateDispatch(uncertain);
        this.activeDispatches.set(dispatchId, uncertain);
        this.publish();
        return;
      }
      this.activeDispatches.delete(dispatchId);
      const failedAt = this.now().toISOString();
      const current = this.store.getDispatch(dispatchId);
      this.store.updateDispatch({
        ...dispatch,
        pendingFeedback: uniqueFeedback(
          feedback,
          current?.pendingFeedback ?? [],
        ),
        error: errorMessage(error).slice(0, 4_000),
        problem: dispatchProblem(
          "startup",
          "revision_start_rejected",
          "codex",
          "confirmed",
          "The coding agent could not start the next package revision",
          failedAt,
          errorMessage(error),
        ),
        mergeStatus: "unavailable",
        mergeDetail: `Package revision could not start: ${errorMessage(error).slice(0, 2_000)}`,
        updatedAt: failedAt,
      });
      this.publish();
      throw error;
    }
    const current = this.store.getDispatch(dispatchId) ?? starting;
    const running = {
      ...transition(
        current,
        "running",
        this.now().toISOString(),
        "agent",
        `The coding agent started package revision ${current.revisionNumber}`,
      ),
      threadId: execution.threadId,
      turnId: execution.turnId,
      model: execution.model,
    };
    this.store.updateDispatch(running);
    this.activeDispatches.set(dispatchId, running);
    const observation = this.observeCompletion(running, execution.completion).catch(
      (error: unknown) => {
        console.error("Failed to record Codex package revision completion", error);
      },
    );
    this.activeObservers.add(observation);
    void observation.finally(() => this.activeObservers.delete(observation));
    this.publish();
  }

  private archiveRevision(dispatch: DispatchRecord): DispatchRevision {
    return {
      number: dispatch.revisionNumber,
      repositoryHead: dispatch.repositoryHead,
      context: dispatch.revisionContext,
      mergePreparation: dispatch.mergePreparation,
      feedback: dispatch.revisionFeedback,
      startedAt: dispatch.revisionStartedAt,
      completedAt: dispatch.review?.completedAt ?? dispatch.updatedAt,
      threadId: dispatch.threadId,
      turnId: dispatch.turnId,
      model: dispatch.model,
      reasoningEffort: dispatch.reasoningEffort,
      status: dispatch.status,
      agentOutcome: dispatch.agentOutcome,
      taskResults: dispatch.taskResults,
      problem: dispatch.problem,
      finalResponse: dispatch.finalResponse,
      validation: dispatch.validation,
      risks: dispatch.risks,
      review: dispatch.review,
      error: dispatch.error,
    };
  }

  private async startReview(dispatchId: string): Promise<void> {
    if (this.activeReviewStarts.has(dispatchId) || this.activeReviews.has(dispatchId)) {
      throw new Error("The independent review is already running");
    }
    const operation = this.executeStartReview(dispatchId).finally(() => {
      this.activeReviewStarts.delete(dispatchId);
      if (!this.activeReviews.has(dispatchId)) {
        this.publish();
      }
    });
    this.activeReviewStarts.set(dispatchId, operation);
    await operation;
    const current = this.store.getDispatch(dispatchId);
    if (
      !this.shuttingDown &&
      current &&
      current.pendingFeedback.length > 0 &&
      current.review?.status !== "running" &&
      !this.activeReviews.has(dispatchId)
    ) {
      await this.startRevision(dispatchId);
    }
  }

  private async executeStartReview(dispatchId: string): Promise<void> {
    const dispatch = this.store.getDispatch(dispatchId);
    if (!dispatch) {
      throw new Error("The selected dispatch no longer exists");
    }
    if (
      dispatch.status !== "completed" ||
      dispatch.agentOutcome !== "succeeded" ||
      dispatch.mergedAt !== null
    ) {
      throw new Error("Only a completed, unmerged coding task can be reviewed");
    }
    if (dispatch.review?.status === "accepted") {
      throw new Error("The selected review has already been accepted");
    }
    if (dispatch.pendingFeedback.length > 0) {
      throw new Error("Apply the queued package changes before reviewing again");
    }
    const requestedAt = this.now().toISOString();
    let fingerprint: string;
    try {
      fingerprint = await this.worktrees.reviewFingerprint(dispatch);
    } catch (error) {
      this.store.updateDispatch({
        ...dispatch,
        review: this.failedReview(
          dispatch.review,
          requestedAt,
          `Could not inspect the managed worktree: ${errorMessage(error)}`,
        ),
        problem: dispatchProblem(
          "review",
          "review_worktree_inspection_failed",
          "git",
          "confirmed",
          "Independent review could not inspect the managed worktree",
          requestedAt,
          errorMessage(error),
        ),
        mergeStatus: "unavailable",
        mergeDetail: "Independent review could not inspect the managed worktree",
        mergePreparation: null,
        updatedAt: requestedAt,
      });
      this.publish();
      return;
    }
    const current = this.store.getDispatch(dispatchId);
    if (!current) {
      throw new Error("The selected dispatch no longer exists");
    }
    if (current.pendingFeedback.length > 0) {
      const updatedAt = this.now().toISOString();
      this.store.updateDispatch({
        ...current,
        mergeStatus: "unavailable",
        mergeDetail: "Requested changes are queued for the next package revision",
        mergePreparation: null,
        updatedAt,
      });
      this.publish();
      return;
    }
    const runningReview: DispatchReview = {
      status: "running",
      requestedAt,
      completedAt: null,
      acceptedAt: null,
      threadId: null,
      model: null,
      summary: null,
      recommendation: null,
      criteria: [],
      changedFiles: [],
      validation: [],
      gaps: [],
      risks: [],
      worktreeFingerprint: fingerprint,
      acceptedWorktreeFingerprint: null,
      error: null,
    };
    const running = {
      ...current,
      review: runningReview,
      problem: null,
      mergeStatus: "unavailable" as const,
      mergeDetail: "Independent acceptance review is running",
      mergePreparation: null,
      updatedAt: requestedAt,
    };
    this.store.updateDispatch(running);
    this.publish();

    let execution: DispatchReviewExecution;
    try {
      execution = await this.reviewer.start({ dispatch: running });
    } catch (error) {
      const failedAt = this.now().toISOString();
      this.store.updateDispatch({
        ...running,
        review: this.failedReview(
          runningReview,
          requestedAt,
          errorMessage(error),
        ),
        problem: dispatchProblem(
          "review",
          "review_start_failed",
          "codex",
          "confirmed",
          "Independent review failed to start",
          failedAt,
          errorMessage(error),
        ),
        mergeDetail: "Independent review failed to start",
        updatedAt: failedAt,
      });
      this.publish();
      return;
    }
    const withExecution: DispatchRecord = {
      ...running,
      review: {
        ...runningReview,
        threadId: execution.threadId,
        model: execution.model,
      },
      updatedAt: this.now().toISOString(),
    };
    this.store.updateDispatch(withExecution);
    this.publish();
    const observation = this.observeReview(
      withExecution,
      fingerprint,
      execution.completion,
    ).catch((error: unknown) => {
      console.error("Failed to record independent dispatch review", error);
    });
    this.activeReviews.set(dispatchId, observation);
  }

  private async observeReview(
    dispatch: DispatchRecord,
    initialFingerprint: string,
    completion: Promise<DispatchReviewCompletion>,
  ): Promise<void> {
    try {
      const response = await completion;
      if (this.shuttingDown) {
        return;
      }
      const fingerprintInput = this.store.getDispatch(dispatch.id) ?? dispatch;
      const finalFingerprint = await this.worktrees.reviewFingerprint(fingerprintInput);
      if (this.shuttingDown) {
        return;
      }
      const current = this.store.getDispatch(dispatch.id) ?? fingerprintInput;
      if (finalFingerprint !== initialFingerprint) {
        throw new Error(
          "The managed worktree changed while it was being reviewed; run the review again",
        );
      }
      const activeReview = current.review ?? dispatch.review;
      if (!activeReview) {
        throw new Error("The persisted independent review state is missing");
      }
      const criteria = this.reviewCriteria(current, response.criteria);
      const recommendation = deriveReviewRecommendation(criteria, response.risks);
      const completedAt = this.now().toISOString();
      this.store.updateDispatch({
        ...current,
        review: {
          ...activeReview,
          status: "completed",
          completedAt,
          summary: response.summary.slice(0, 8_000),
          recommendation,
          criteria,
          changedFiles: response.changedFiles.map((item) => item.slice(0, 2_000)).slice(0, 500),
          validation: response.validation.map((item) => item.slice(0, 2_000)).slice(0, 100),
          gaps: response.gaps.map((item) => item.slice(0, 2_000)).slice(0, 100),
          risks: response.risks.map((item) => item.slice(0, 2_000)).slice(0, 100),
          worktreeFingerprint: finalFingerprint,
          acceptedWorktreeFingerprint: null,
          error: null,
        },
        problem: null,
        mergeStatus: "unavailable",
        mergeDetail: recommendation === "approve"
          ? "Independent review passed; user acceptance is required"
          : "Independent review found gaps; inspect the report before accepting",
        mergePreparation: null,
        updatedAt: completedAt,
      });
    } catch (error) {
      if (!this.shuttingDown) {
        const current = this.store.getDispatch(dispatch.id) ?? dispatch;
        const failedAt = this.now().toISOString();
        this.store.updateDispatch({
          ...current,
          review: this.failedReview(
            current.review,
            current.review?.requestedAt ?? dispatch.review?.requestedAt ?? failedAt,
            errorMessage(error),
          ),
          problem: dispatchProblem(
            "review",
            "review_failed",
            "codex",
            "confirmed",
            "Independent review failed",
            failedAt,
            errorMessage(error),
          ),
          mergeStatus: "unavailable",
          mergeDetail: "Independent review failed; run it again",
          mergePreparation: null,
          updatedAt: failedAt,
        });
      }
    } finally {
      this.activeReviews.delete(dispatch.id);
      if (!this.shuttingDown) {
        const current = this.store.getDispatch(dispatch.id);
        if (current && current.pendingFeedback.length > 0) {
          try {
            await this.startRevision(dispatch.id);
          } catch (error) {
            console.error("Failed to start queued package changes", error);
          }
        }
        this.publish();
      }
    }
  }

  private async executeAcceptReview(dispatchId: string): Promise<void> {
    const dispatch = this.store.getDispatch(dispatchId);
    if (!dispatch?.review || dispatch.review.status !== "completed") {
      throw new Error("Complete the independent review before accepting it");
    }
    if (dispatch.pendingFeedback.length > 0) {
      throw new Error("Apply the queued package changes before accepting the review");
    }
    const currentFingerprint = await this.worktrees.reviewFingerprint(dispatch);
    if (currentFingerprint !== dispatch.review.worktreeFingerprint) {
      const updatedAt = this.now().toISOString();
      this.store.updateDispatch({
        ...dispatch,
        review: this.failedReview(
          dispatch.review,
          dispatch.review.requestedAt,
          "The managed worktree changed after review; run the review again",
        ),
        mergeStatus: "unavailable",
        mergeDetail: "The review is stale because the managed worktree changed",
        mergePreparation: null,
        problem: dispatchProblem(
          "review",
          "review_stale",
          "git",
          "confirmed",
          "The managed worktree changed after review",
          updatedAt,
        ),
        updatedAt,
      });
      this.publish();
      return;
    }
    const stored = this.store.getPlan(dispatch.planId, dispatch.baseWorktreeId);
    const workPackage = stored?.plan.packages.find(
      (item) => item.id === dispatch.packageId,
    );
    let merge: Awaited<ReturnType<DispatchWorktreeManager["finalize"]>> = workPackage
      ? await this.worktrees
          .finalize(
            dispatch,
            workPackage.commitMessage,
            dispatch.review.worktreeFingerprint ?? "",
          )
          .catch((error: unknown) => ({
            status: "blocked" as const,
            detail: errorMessage(error).slice(0, 2_000),
          }))
      : {
          status: "blocked" as const,
          detail: "The approved work package no longer exists",
        };
    let acceptedWorktreeFingerprint: string | null = null;
    if (
      merge.acceptedWorktreeFingerprint ||
      merge.status === "ready" ||
      Boolean(merge.preparation?.conflicts.length)
    ) {
      try {
        acceptedWorktreeFingerprint = merge.acceptedWorktreeFingerprint ??
          await this.worktrees.reviewFingerprint(dispatch);
      } catch (error) {
        merge = {
          status: "blocked",
          detail:
            `BacklogSmith could not pin the accepted package: ${errorMessage(error).slice(0, 2_000)}`,
        };
      }
    }
    const acceptedAt = this.now().toISOString();
    this.store.updateDispatch({
      ...dispatch,
      review: acceptedWorktreeFingerprint
        ? {
            ...dispatch.review,
            status: "accepted",
            acceptedAt,
            acceptedWorktreeFingerprint,
          }
        : dispatch.review,
      mergeStatus: merge.status,
      mergeDetail: merge.detail,
      mergePreparation: merge.preparation
        ? { ...merge.preparation, checkedAt: acceptedAt }
        : null,
      updatedAt: acceptedAt,
    });
    this.publish();
  }

  private reviewCriteria(
    dispatch: DispatchRecord,
    results: ReviewCriterionResult[],
  ): DispatchReviewCriterion[] {
    const byId = new Map(results.map((item) => [item.criterionId, item]));
    if (byId.size !== results.length) {
      throw new Error("Independent review returned duplicate acceptance criteria");
    }
    const criteria = dispatchCriterionDefinitions(dispatch).map((definition) => {
      const result = byId.get(definition.criterionId);
      if (!result) {
        throw new Error(`Independent review omitted criterion ${definition.criterionId}`);
      }
      byId.delete(definition.criterionId);
      const gapKind = result.gapKind ??
        (result.verdict === "passed" && result.gap === null
          ? null
          : result.verdict === "not_verified"
            ? "verification"
            : "implementation");
      const verdict = gapKind === "verification"
        ? "not_verified" as const
        : gapKind === "implementation" && result.verdict === "passed"
          ? "partial" as const
          : result.verdict;
      return {
        ...definition,
        criterion: definition.criterion.slice(0, 2_000),
        verdict,
        evidence: result.evidence.map((value) => value.slice(0, 2_000)).slice(0, 20),
        gap: result.gap?.slice(0, 2_000) ?? null,
        gapKind,
        manualVerification: null,
      };
    });
    if (byId.size > 0) {
      throw new Error("Independent review returned unknown acceptance criteria");
    }
    return criteria;
  }

  private failedReview(
    previous: DispatchReview | null,
    requestedAt: string,
    error: string,
  ): DispatchReview {
    return {
      status: "failed",
      requestedAt,
      completedAt: null,
      acceptedAt: null,
      threadId: previous?.threadId ?? null,
      model: previous?.model ?? null,
      summary: null,
      recommendation: null,
      criteria: [],
      changedFiles: [],
      validation: [],
      gaps: [],
      risks: [],
      worktreeFingerprint: previous?.worktreeFingerprint ?? null,
      acceptedWorktreeFingerprint: null,
      error: error.slice(0, 4_000),
    };
  }

  private completeCoveredInputs(dispatch: DispatchRecord): void {
    const plan = this.store
      .listPlans(dispatch.baseWorktreeId)
      .find((item) =>
        item.packages.some((workPackage) =>
          workPackage.logicalId === dispatch.packageLogicalId
        )
      ) ?? this.store.getPlan(dispatch.planId, dispatch.baseWorktreeId)?.plan;
    if (!plan) {
      return;
    }
    const mergedPackageLogicalIds = new Set(
      this.store
        .listRepositoryDispatchLifecycle(dispatch.repositoryId)
        .filter((item) => item.mergedAt !== null)
        .map((item) => item.packageLogicalId),
    );
    const completedRequirementIds = new Set(
      plan.requirements
        .filter((requirement) => {
          const packageLogicalIds = plan.packages
            .filter((item) => item.requirementIds.includes(requirement.id))
            .map((item) => item.logicalId);
          return packageLogicalIds.length > 0 &&
            packageLogicalIds.every((id) => mergedPackageLogicalIds.has(id));
        })
        .map((item) => item.id),
    );
    const timestamp = this.now().toISOString();
    for (const source of plan.sourceTasks) {
      const requirementIds = plan.requirements
        .filter((item) => item.sourceTaskId === source.id)
        .map((item) => item.id);
      if (
        requirementIds.length > 0 &&
        requirementIds.every((id) => completedRequirementIds.has(id))
      ) {
        this.store.completeTask(source.id, dispatch.repositoryId, timestamp);
      }
    }
  }

  private currentDispatch(fallback: DispatchRecord): DispatchRecord {
    return this.activeDispatches.get(fallback.id) ?? this.store.getDispatch(fallback.id) ?? fallback;
  }

  private recordActivity(
    dispatchId: string,
    revisionNumber: number,
    update: DispatchActivityUpdate,
  ): void {
    if (this.shuttingDown) {
      return;
    }
    const current = this.store.getDispatch(dispatchId);
    if (!current || current.revisionNumber !== revisionNumber) {
      return;
    }
    const id = update.id.trim().slice(0, 500);
    const title = update.title.trim().slice(0, 240);
    if (!id || !title) {
      return;
    }
    const at = Number.isNaN(Date.parse(update.at))
      ? this.now().toISOString()
      : update.at;
    const detail = update.detail?.trim().slice(0, 1_000) || null;
    const existingIndex = current.activity.findIndex((event) => event.id === id);
    const existing = current.activity[existingIndex];
    if (
      existing &&
      existing.status !== "running" &&
      update.status === "running"
    ) {
      return;
    }
    const activity: DispatchActivityEvent = {
      id,
      revisionNumber,
      kind: update.kind,
      status: update.status,
      title,
      detail,
      startedAt: existing?.startedAt ?? at,
      completedAt: update.status === "running"
        ? existing?.completedAt ?? null
        : at,
    };
    if (
      existing &&
      existing.kind === activity.kind &&
      existing.status === activity.status &&
      existing.title === activity.title &&
      existing.detail === activity.detail &&
      existing.completedAt === activity.completedAt
    ) {
      return;
    }
    const events = existingIndex === -1
      ? [...current.activity, activity]
      : current.activity.map((event, index) =>
          index === existingIndex ? activity : event
        );
    const updated = {
      ...current,
      activity: events.slice(-80),
      updatedAt: this.now().toISOString(),
    };
    this.store.updateDispatch(updated);
    if (this.activeDispatches.has(dispatchId)) {
      this.activeDispatches.set(dispatchId, updated);
    }
    this.publish();
  }

  private publish(): void {
    this.listener?.();
  }
}
