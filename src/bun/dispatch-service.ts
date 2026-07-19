import { z } from "zod";
import type {
  AgentOutcome,
  DispatchFeedback,
  DispatchRecord,
  DispatchRevision,
  DispatchReview,
  DispatchReviewCriterion,
  DispatchStatus,
  DispatchTransition,
  MergeStatus,
  PlanRecord,
  ReviewCriterionVerdict,
  ReviewRecommendation,
  WorkPackage,
  WorktreeContext,
  WorkspaceSnapshot,
} from "../shared/rpc";
import { isDispatchRetryable } from "../shared/rpc";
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
});
const dispatchMutationSchema = z.object({ dispatchId: z.string().uuid() });
const requestChangesSchema = dispatchMutationSchema.extend({
  content: z.string().trim().max(20_000),
});

export interface DispatchExecutorInput {
  project: WorktreeContext;
  plan: PlanRecord;
  workPackage: WorkPackage;
}

export interface DispatchRevisionExecutorInput {
  dispatch: DispatchRecord;
  feedback: DispatchFeedback[];
}

export interface DispatchExecution {
  threadId: string;
  turnId: string;
  model: string;
  completion: Promise<DispatchCompletion>;
}

export interface DispatchCompletion {
  outcome: AgentOutcome;
  summary: string;
  validation: string[];
  risks: string[];
}

export interface DispatchExecutor {
  readonly providerId: string;
  beginShutdown(): void;
  prepare?(): Promise<void>;
  start(input: DispatchExecutorInput): Promise<DispatchExecution>;
  revise?(input: DispatchRevisionExecutorInput): Promise<DispatchExecution>;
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
  finalize(
    dispatch: DispatchRecord,
    commitMessage: string,
    expectedFingerprint: string,
  ): Promise<{
    acceptedWorktreeFingerprint?: string;
    detail: string;
    status: MergeStatus;
  }>;
  reviewFingerprint(dispatch: DispatchRecord): Promise<string>;
  merge(dispatch: DispatchRecord): Promise<string>;
}

interface DispatchServiceDependencies {
  collectContext?: (project: WorktreeContext) => Promise<RepositoryContextSnapshot>;
  createId?: () => string;
  now?: () => Date;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
  private readonly activeReviewAcceptances = new Map<string, Promise<void>>();
  private readonly activeReviews = new Map<string, Promise<void>>();
  private readonly activeReviewStarts = new Map<string, Promise<void>>();
  private readonly activeRevisionStarts = new Map<string, Promise<void>>();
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
      this.activeRevisionStarts.size > 0;
  }

  activeReviewCount(): number {
    return new Set([
      ...this.activeReviewStarts.keys(),
      ...this.activeReviews.keys(),
    ]).size;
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
    const run = this.executeStart(registered, parsed.planId, parsed.packageId).finally(() => {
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
      if (latest && latest.status !== "cancelling") {
        return;
      }
      const detail = `Cancellation request failed: ${errorMessage(error).slice(0, 2_000)}`;
      const running = transition(
        cancelling,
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
    const dispatch = this.store.getDispatch(dispatchId);
    if (!dispatch) {
      throw new Error("The selected dispatch no longer exists");
    }
    const mergeKey = dispatch.baseWorktreeId;
    if (this.activeMergesByBase.has(mergeKey)) {
      throw new Error("Another package is already being merged into this base worktree");
    }
    const operation = Promise.resolve().then(() => this.executeMerge(dispatchId));
    this.activeMergesByBase.set(mergeKey, operation);
    this.activeMutations.add(operation);
    try {
      await operation;
    } finally {
      this.activeMutations.delete(operation);
      this.activeMergesByBase.delete(mergeKey);
    }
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
    if (this.activeReviewAcceptances.has(dispatchId)) {
      throw new Error("The selected review is already being accepted");
    }
    if (this.activeReviewStarts.has(dispatchId) || this.activeReviews.has(dispatchId)) {
      throw new Error("The independent review is still running");
    }
    if (this.activeRevisionStarts.has(dispatchId)) {
      throw new Error("The requested package changes are starting");
    }
    const operation = this.executeAcceptReview(dispatchId);
    this.activeReviewAcceptances.set(dispatchId, operation);
    this.activeMutations.add(operation);
    try {
      await operation;
    } finally {
      this.activeMutations.delete(operation);
      this.activeReviewAcceptances.delete(dispatchId);
    }
  }

  async requestChanges(input: unknown): Promise<void> {
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const parsed = requestChangesSchema.parse(input);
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
      await this.startRevision(queued.id);
    }
  }

  private async executeMerge(dispatchId: string): Promise<void> {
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
    const mergeCommit = await this.worktrees.merge(dispatch);
    const timestamp = this.now().toISOString();
    this.store.updateDispatch({
      ...dispatch,
      mergeStatus: "merged",
      mergeDetail: "Merged into the base worktree",
      mergedAt: timestamp,
      mergeCommit,
      updatedAt: timestamp,
    });
    this.completeCoveredInputs(dispatch);
    this.publish();
  }

  private async executeStart(
    registered: RegisteredProject,
    planId: string,
    packageId: string,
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
    await this.executor.prepare?.();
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
      schemaVersion: 3,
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
      revisionFeedback: [],
      pendingFeedback: [],
      revisions: [],
      threadId: null,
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
      mergeDetail: "The coding task has not completed",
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
        project: managed.registered.selected,
        plan: stored.plan,
        workPackage,
      });
    } catch (error) {
      if (error instanceof DispatchStartUncertainError) {
        const uncertain = {
          ...transition(
            starting,
            "starting",
            this.now().toISOString(),
            "backlogsmith",
            "Codex may have started the managed-worktree turn, but its identity could not be confirmed",
          ),
          threadId: error.threadId,
          error: errorMessage(error).slice(0, 4_000),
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
      const failed = {
        ...transition(
          starting,
          interrupted ? "interrupted" : "failed",
          this.now().toISOString(),
          interrupted ? "backlogsmith" : "agent",
          interrupted
            ? "BacklogSmith closed while the coding-agent turn was starting"
            : "The coding agent rejected the dispatch before the turn started",
        ),
        error: failureMessage.slice(0, 4_000),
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
        starting,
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
        const current = this.currentDispatch(dispatch);
        const wasCancelled = current.status === "cancelling";
        const resultStatus = wasCancelled
          ? "cancelled"
          : response.outcome === "succeeded"
            ? "completed"
            : response.outcome;
        const retryFeedback = current.revisionNumber > 1 &&
            (wasCancelled || response.outcome !== "succeeded")
          ? current.revisionFeedback
          : [];
        const completed: DispatchRecord = {
          ...transition(
            current,
            resultStatus,
            this.now().toISOString(),
            "agent",
            wasCancelled
              ? "The coding agent ended the turn after cancellation"
              : response.outcome === "succeeded"
                ? "The coding agent completed the approved work package"
                : `The coding agent reported a ${response.outcome} outcome`,
          ),
          agentOutcome: wasCancelled ? null : response.outcome,
          finalResponse: wasCancelled ? null : response.summary.slice(0, 8_000),
          validation: wasCancelled
            ? []
            : response.validation.map((item) => item.slice(0, 1_000)).slice(0, 20),
          risks: wasCancelled
            ? []
            : response.risks.map((item) => item.slice(0, 1_000)).slice(0, 20),
          error: !wasCancelled && response.outcome === "failed"
            ? response.summary.slice(0, 4_000)
            : null,
          pendingFeedback: uniqueFeedback(
            retryFeedback,
            current.pendingFeedback,
          ),
        };
        const hasPendingFeedback = completed.pendingFeedback.length > 0;
        const shouldStartRevision = !wasCancelled &&
          response.outcome === "succeeded" &&
          hasPendingFeedback;
        const persisted = hasPendingFeedback
          ? {
              ...completed,
              mergeStatus: "unavailable" as const,
              mergeDetail: shouldStartRevision
                ? "Requested changes are ready to start in the next revision"
                : "Requested changes are preserved and ready to retry",
            }
          : !wasCancelled && response.outcome === "succeeded"
            ? {
                ...completed,
                mergeStatus: "unavailable" as const,
                mergeDetail: "Independent acceptance review is starting",
              }
            : !wasCancelled
              ? {
                  ...completed,
                  mergeStatus: "blocked" as const,
                  mergeDetail: response.outcome === "blocked"
                    ? "The coding agent reported blockers; no commit was created"
                    : "The coding agent reported failure; no commit was created",
                }
              : completed;
        this.store.updateDispatch(persisted);
        nextAction = shouldStartRevision
          ? "revision"
          : !wasCancelled && response.outcome === "succeeded"
            ? "review"
            : null;
      }
    } catch (error) {
      if (!this.shuttingDown) {
        const current = this.currentDispatch(dispatch);
        const wasCancelled = current.status === "cancelling";
        this.store.updateDispatch({
          ...transition(
            current,
            wasCancelled ? "cancelled" : "failed",
            this.now().toISOString(),
            "agent",
            wasCancelled
              ? "The coding agent interrupted the turn"
              : "The coding agent reported a failed turn",
          ),
          error: wasCancelled ? null : errorMessage(error).slice(0, 4_000),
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
            mergeStatus: "unavailable" as const,
            mergeDetail:
              "The unconfirmed coding turn was stopped and its unchanged managed worktree was removed",
          };
      this.store.updateDispatch(cleaned);
      this.activeDispatches.delete(dispatch.id);
      this.publish();
    }
  }

  private async startRevision(dispatchId: string): Promise<void> {
    if (this.activeRevisionStarts.has(dispatchId)) {
      throw new Error("The requested package changes are already starting");
    }
    if (this.activeReviewStarts.has(dispatchId) || this.activeReviews.has(dispatchId)) {
      throw new Error("The independent review is still running");
    }
    const operation = this.executeStartRevision(dispatchId);
    this.activeRevisionStarts.set(dispatchId, operation);
    this.activeMutations.add(operation);
    try {
      await operation;
    } finally {
      this.activeMutations.delete(operation);
      this.activeRevisionStarts.delete(dispatchId);
    }
  }

  private async executeStartRevision(dispatchId: string): Promise<void> {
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
    if (dispatch.pendingFeedback.length === 0) {
      throw new Error("There are no queued package changes");
    }
    if (
      dispatch.mergedAt !== null ||
      dispatch.mergeCommit !== null ||
      dispatch.review?.status === "accepted"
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
        revisionFeedback: feedback,
        pendingFeedback: [],
        revisions: [...dispatch.revisions, archivedRevision],
        turnId: null,
        model: null,
        agentOutcome: null,
        finalResponse: null,
        validation: [],
        risks: [],
        review: null,
        error: null,
        mergeStatus: "unavailable",
        mergeDetail: `Package revision ${dispatch.revisionNumber + 1} is starting`,
      },
      "starting",
      startedAt,
      "user",
      `User requested package revision ${dispatch.revisionNumber + 1}`,
    );
    this.store.updateDispatch(starting);
    this.activeDispatches.set(dispatchId, starting);
    this.publish();

    let execution: DispatchExecution;
    try {
      execution = await this.executor.revise({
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
      feedback: dispatch.revisionFeedback,
      startedAt: dispatch.revisionStartedAt,
      completedAt: dispatch.review?.completedAt ?? dispatch.updatedAt,
      threadId: dispatch.threadId,
      turnId: dispatch.turnId,
      model: dispatch.model,
      status: dispatch.status,
      agentOutcome: dispatch.agentOutcome,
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
        mergeStatus: "unavailable",
        mergeDetail: "Independent review could not inspect the managed worktree",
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
      mergeStatus: "unavailable" as const,
      mergeDetail: "Independent acceptance review is running",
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
      const current = this.store.getDispatch(dispatch.id) ?? dispatch;
      const finalFingerprint = await this.worktrees.reviewFingerprint(current);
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
      const recommendation = this.reviewRecommendation(response, criteria);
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
        mergeStatus: "unavailable",
        mergeDetail: recommendation === "approve"
          ? "Independent review passed; user acceptance is required"
          : "Independent review found gaps; inspect the report before accepting",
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
          mergeStatus: "unavailable",
          mergeDetail: "Independent review failed; run it again",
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
        updatedAt,
      });
      this.publish();
      return;
    }
    const stored = this.store.getPlan(dispatch.planId, dispatch.baseWorktreeId);
    const workPackage = stored?.plan.packages.find(
      (item) => item.id === dispatch.packageId,
    );
    let merge = workPackage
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
    if (merge.status === "ready") {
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
      review: merge.status === "ready"
        ? {
            ...dispatch.review,
            status: "accepted",
            acceptedAt,
            acceptedWorktreeFingerprint,
          }
        : dispatch.review,
      mergeStatus: merge.status,
      mergeDetail: merge.detail,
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
      return {
        ...definition,
        criterion: definition.criterion.slice(0, 2_000),
        verdict: result.verdict,
        evidence: result.evidence.map((value) => value.slice(0, 2_000)).slice(0, 20),
        gap: result.gap?.slice(0, 2_000) ?? null,
      };
    });
    if (byId.size > 0) {
      throw new Error("Independent review returned unknown acceptance criteria");
    }
    return criteria;
  }

  private reviewRecommendation(
    response: DispatchReviewCompletion,
    criteria: DispatchReviewCriterion[],
  ): ReviewRecommendation {
    if (response.recommendation !== "approve") {
      return response.recommendation;
    }
    if (
      response.gaps.length > 0 ||
      criteria.some((item) =>
        item.verdict === "failed" ||
        item.verdict === "partial" ||
        item.gap !== null
      )
    ) {
      return "changes_required";
    }
    if (
      response.risks.length > 0 ||
      criteria.some((item) =>
        item.verdict === "not_verified" ||
        item.evidence.length === 0
      )
    ) {
      return "manual_review";
    }
    return "approve";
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
        this.store.setTaskStatus(source.id, dispatch.repositoryId, "done", timestamp);
      }
    }
  }

  private currentDispatch(fallback: DispatchRecord): DispatchRecord {
    return this.activeDispatches.get(fallback.id) ?? this.store.getDispatch(fallback.id) ?? fallback;
  }

  private publish(): void {
    this.listener?.();
  }
}
