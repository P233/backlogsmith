import { z } from "zod";
import type {
  AgentOutcome,
  DispatchRecord,
  DispatchStatus,
  DispatchTransition,
  MergeStatus,
  PlanRecord,
  WorkPackage,
  WorktreeContext,
  WorkspaceSnapshot,
} from "../shared/rpc";
import { isDispatchRetryable } from "../shared/rpc";
import type { AppStore } from "./app-store";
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

export interface DispatchExecutorInput {
  project: WorktreeContext;
  plan: PlanRecord;
  workPackage: WorkPackage;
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
  start(input: DispatchExecutorInput): Promise<DispatchExecution>;
  cancel?(threadId: string, turnId: string): Promise<void>;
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
  evaluate(dispatch: DispatchRecord): Promise<{ detail: string; status: MergeStatus }>;
  finalize(
    dispatch: DispatchRecord,
    commitMessage: string,
  ): Promise<{ detail: string; status: MergeStatus }>;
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
  private readonly activeMerges = new Map<string, Promise<void>>();
  private readonly collectContext: (project: WorktreeContext) => Promise<RepositoryContextSnapshot>;
  private readonly createId: () => string;
  private listener: (() => void) | null = null;
  private readonly now: () => Date;
  private shuttingDown = false;

  constructor(
    private readonly store: AppStore,
    private readonly executor: DispatchExecutor,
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
      this.activeMutations.size > 0;
  }

  recoverInterrupted(): number {
    return this.store.interruptActiveDispatches(
      this.now().toISOString(),
      "The previous BacklogSmith session ended before the coding agent reported completion",
    );
  }

  async prepareForShutdown(stopExecutor: () => Promise<void>): Promise<void> {
    this.shuttingDown = true;
    this.executor.beginShutdown();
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
      await Promise.allSettled([...this.activeObservers, ...this.activeMutations]);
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
    if (this.activeMerges.has(dispatchId)) {
      throw new Error("The selected dispatch is already being merged");
    }
    const operation = this.executeMerge(dispatchId);
    this.activeMerges.set(dispatchId, operation);
    this.activeMutations.add(operation);
    try {
      await operation;
    } finally {
      this.activeMutations.delete(operation);
      this.activeMerges.delete(dispatchId);
    }
  }

  private async executeMerge(dispatchId: string): Promise<void> {
    const dispatch = this.store.getDispatch(dispatchId);
    if (!dispatch) {
      throw new Error("The selected dispatch no longer exists");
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
      schemaVersion: 1,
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
      threadId: null,
      turnId: null,
      model: null,
      status: "starting",
      agentOutcome: null,
      finalResponse: null,
      validation: [],
      risks: [],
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
    this.store.recordDispatch(starting);
    this.activeDispatches.set(starting.id, starting);

    let execution: DispatchExecution;
    try {
      execution = await this.executor.start({
        project: managed.registered.selected,
        plan: stored.plan,
        workPackage,
      });
    } catch (error) {
      const interrupted = this.shuttingDown;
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
        error: errorMessage(error).slice(0, 4_000),
      };
      this.store.updateDispatch(failed);
      this.activeDispatches.delete(starting.id);
      this.publish();
      throw error;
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
        let completed: DispatchRecord = {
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
        };
        if (!wasCancelled && response.outcome === "succeeded") {
          const stored = this.store.getPlan(completed.planId, completed.baseWorktreeId);
          const workPackage = stored?.plan.packages.find(
            (item) => item.id === completed.packageId,
          );
          const merge = workPackage
            ? await this.worktrees
                .finalize(completed, workPackage.commitMessage)
                .catch((error: unknown) => ({
                  status: "blocked" as const,
                  detail: errorMessage(error).slice(0, 2_000),
                }))
            : {
                status: "blocked" as const,
                detail: "The approved work package no longer exists",
              };
          completed = {
            ...completed,
            mergeStatus: merge.status,
            mergeDetail: merge.detail,
          };
        } else if (!wasCancelled) {
          completed = {
            ...completed,
            mergeStatus: "blocked",
            mergeDetail: response.outcome === "blocked"
              ? "The coding agent reported blockers; no commit was created"
              : "The coding agent reported failure; no commit was created",
          };
        }
        this.store.updateDispatch(completed);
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
        });
      }
    } finally {
      this.activeDispatches.delete(dispatch.id);
      if (!this.shuttingDown) {
        this.publish();
      }
    }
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
