import { z } from "zod";
import type {
  DispatchRecord,
  DispatchStatus,
  DispatchTransition,
  MergeStatus,
  PlanRecord,
  WorkPackage,
  WorktreeContext,
  WorkspaceSnapshot,
} from "../shared/rpc";
import type { AppStore } from "./app-store";
import type { RegisteredProject } from "./project-registry-service";
import {
  collectRepositoryContext,
  type RepositoryContextSnapshot,
} from "./repository-context";
import { createWorkspaceSnapshot } from "./workspace-snapshot";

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
  completion: Promise<string>;
}

export interface DispatchExecutor {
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
    return this.activeStarts.size > 0 || this.activeDispatches.size > 0;
  }

  recoverInterrupted(): number {
    return this.store.interruptActiveDispatches(
      this.now().toISOString(),
      "The previous BacklogSmith session ended before Codex reported completion",
    );
  }

  async prepareForShutdown(): Promise<void> {
    this.shuttingDown = true;
    await Promise.allSettled(this.activeStarts.values());
    for (const active of this.activeDispatches.values()) {
      this.store.updateDispatch({
        ...transition(
          active,
          "interrupted",
          this.now().toISOString(),
          "backlogsmith",
          "BacklogSmith closed before Codex reported completion",
        ),
        error: "BacklogSmith closed before Codex reported completion",
      });
    }
    this.activeDispatches.clear();
  }

  async start(registered: RegisteredProject, input: unknown): Promise<WorkspaceSnapshot> {
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const parsed = startDispatchSchema.parse(input);
    const key = `${parsed.planId}:${parsed.packageId}`;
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
      throw new Error("The selected Codex dispatch is not running");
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
    const { dispatchId } = dispatchMutationSchema.parse(input);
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
    const workPackage = stored.plan.packages.find((item) => item.id === packageId);
    if (!workPackage) {
      throw new Error("The selected work package no longer exists");
    }
    const mergedPackageIds = new Set(
      this.store
        .listRepositoryDispatches(project.repositoryId)
        .filter((dispatch) => dispatch.planId === planId && dispatch.mergedAt !== null)
        .map((dispatch) => dispatch.packageId),
    );
    if (workPackage.dependsOn.some((id) => !mergedPackageIds.has(id))) {
      throw new Error("Merge this package's dependencies before dispatching it");
    }
    if (
      this.store
        .listRepositoryDispatches(project.repositoryId)
        .some((dispatch) =>
          dispatch.planId === planId &&
          dispatch.packageId === packageId &&
          dispatch.status !== "failed" &&
          dispatch.status !== "cancelled" &&
          dispatch.status !== "interrupted"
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
      throw new Error("BacklogSmith is shutting down");
    }
    const timestamp = this.now().toISOString();
    const starting: DispatchRecord = {
      id: dispatchId,
      repositoryId: project.repositoryId,
      baseWorktreeId: project.worktreeId,
      worktreeId: managed.registered.selected.worktreeId,
      worktreePath: managed.registered.selected.root,
      branch: managed.branch,
      planId: stored.plan.id,
      planTitle: stored.plan.title,
      packageId: workPackage.id,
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
      finalResponse: null,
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
      const failed = {
        ...transition(
          starting,
          "failed",
          this.now().toISOString(),
          "codex",
          "Codex rejected the dispatch before the turn started",
        ),
        error: errorMessage(error).slice(0, 4_000),
      };
      this.store.updateDispatch(failed);
      this.activeDispatches.delete(starting.id);
      this.publish();
      throw error;
    }
    if (this.shuttingDown) {
      void execution.completion.catch(() => undefined);
      throw new Error("BacklogSmith is shutting down");
    }

    const running: DispatchRecord = {
      ...transition(
        starting,
        "running",
        this.now().toISOString(),
        "codex",
        "Codex started the managed worktree turn",
      ),
      threadId: execution.threadId,
      turnId: execution.turnId,
      model: execution.model,
    };
    this.store.updateDispatch(running);
    this.activeDispatches.set(running.id, running);
    void this.observeCompletion(running, execution.completion).catch((error: unknown) => {
      console.error("Failed to record Codex dispatch completion", error);
    });
    return createWorkspaceSnapshot(this.store, managed.registered.project, project);
  }

  private async observeCompletion(
    dispatch: DispatchRecord,
    completion: Promise<string>,
  ): Promise<void> {
    try {
      const response = await completion;
      if (!this.shuttingDown) {
        const current = this.currentDispatch(dispatch);
        const wasCancelled = current.status === "cancelling";
        let completed: DispatchRecord = {
          ...transition(
            current,
            wasCancelled ? "cancelled" : "completed",
            this.now().toISOString(),
            "codex",
            wasCancelled
              ? "Codex ended the turn after cancellation"
              : "Codex completed the approved work package",
          ),
          finalResponse: wasCancelled ? null : response.slice(0, 100_000),
          error: null,
        };
        if (!wasCancelled) {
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
            "codex",
            wasCancelled ? "Codex interrupted the turn" : "Codex reported a failed turn",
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
    const stored = this.store.getPlan(dispatch.planId, dispatch.baseWorktreeId);
    if (!stored) {
      return;
    }
    const mergedPackageIds = new Set(
      this.store
        .listRepositoryDispatches(dispatch.repositoryId)
        .filter((item) => item.planId === dispatch.planId && item.mergedAt !== null)
        .map((item) => item.packageId),
    );
    const timestamp = this.now().toISOString();
    for (const source of stored.plan.sourceTasks) {
      const packageIds = stored.plan.packages
        .filter((item) => item.sourceTaskIds.includes(source.id))
        .map((item) => item.id);
      if (packageIds.length > 0 && packageIds.every((id) => mergedPackageIds.has(id))) {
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
