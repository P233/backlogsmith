import { z } from "zod";
import type {
  DispatchRecord,
  DispatchStatus,
  DispatchTransition,
  PlanItem,
  PlanRecord,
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
  itemIndexes: z.array(z.number().int().min(0)).min(1).max(30).refine(
    (indexes) => new Set(indexes).size === indexes.length,
    "Dispatch contains duplicate plan item indexes",
  ),
});
const cancelDispatchSchema = z.object({ dispatchId: z.string().uuid() });

export interface DispatchExecutorInput {
  project: WorktreeContext;
  plan: PlanRecord;
  items: Array<{ index: number; item: PlanItem }>;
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
    transitions: [
      ...dispatch.transitions,
      { status, at, initiator, detail },
    ],
  };
}

export class DispatchService {
  private activeDispatch: DispatchRecord | null = null;
  private activeStart: Promise<WorkspaceSnapshot> | null = null;
  private readonly collectContext: (project: WorktreeContext) => Promise<RepositoryContextSnapshot>;
  private readonly createId: () => string;
  private listener: (() => void) | null = null;
  private readonly now: () => Date;
  private shuttingDown = false;

  constructor(
    private readonly store: AppStore,
    private readonly executor: DispatchExecutor,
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
    return this.activeStart !== null || this.activeDispatch !== null;
  }

  recoverInterrupted(): number {
    return this.store.interruptActiveDispatches(
      this.now().toISOString(),
      "The previous BacklogSmith session ended before Codex reported completion",
    );
  }

  prepareForShutdown(): void {
    this.shuttingDown = true;
    const active = this.activeDispatch;
    this.activeDispatch = null;
    if (!active) {
      return;
    }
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

  start(registered: RegisteredProject, input: unknown): Promise<WorkspaceSnapshot> {
    if (this.shuttingDown) {
      return Promise.reject(new Error("BacklogSmith is shutting down"));
    }
    if (this.isActive()) {
      return Promise.reject(new Error("A Codex dispatch is already running"));
    }
    const run = this.executeStart(registered, input).finally(() => {
      this.activeStart = null;
    });
    this.activeStart = run;
    return run;
  }

  async cancel(input: unknown): Promise<void> {
    const { dispatchId } = cancelDispatchSchema.parse(input);
    const active = this.activeDispatch;
    if (!active || active.id !== dispatchId || active.status !== "running") {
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
    this.activeDispatch = cancelling;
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
      this.activeDispatch = running;
      this.publish();
      throw error;
    }
  }

  private async executeStart(
    registered: RegisteredProject,
    input: unknown,
  ): Promise<WorkspaceSnapshot> {
    const parsed = startDispatchSchema.parse(input);
    const project = registered.selected;
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const stored = this.store.getPlan(parsed.planId, project.worktreeId);
    if (!stored) {
      throw new Error("The selected plan no longer exists in this repository");
    }
    const sortedIndexes = [...parsed.itemIndexes].sort((left, right) => left - right);
    const items = sortedIndexes.map((index) => {
      const item = stored.plan.items[index];
      if (!item) {
        throw new Error("The dispatch contains an invalid plan item");
      }
      return { index, item };
    });
    const currentContext = await this.collectContext(project);
    if (!contextMatches(stored.context, currentContext)) {
      throw new Error(
        "The repository context changed after this plan was generated; create a fresh plan before dispatching",
      );
    }
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }

    const timestamp = this.now().toISOString();
    const starting: DispatchRecord = {
      id: this.createId(),
      repositoryId: project.repositoryId,
      worktreeId: project.worktreeId,
      worktreePath: project.root,
      planId: stored.plan.id,
      planTitle: stored.plan.title,
      repositoryHead: project.head,
      items: items.map(({ index, item }) => ({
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
      transitions: [
        {
          status: "starting",
          at: timestamp,
          initiator: "user",
          detail: "User approved the selected plan items",
        },
      ],
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.store.recordDispatch(starting);
    this.activeDispatch = starting;

    let execution: DispatchExecution;
    try {
      execution = await this.executor.start({ project, plan: stored.plan, items });
    } catch (error) {
      if (!this.shuttingDown) {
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
        this.activeDispatch = null;
        this.publish();
      }
      throw error;
    }
    if (this.shuttingDown) {
      void execution.completion.catch(() => {});
      throw new Error("BacklogSmith is shutting down");
    }

    const running: DispatchRecord = {
      ...transition(
        starting,
        "running",
        this.now().toISOString(),
        "codex",
        "Codex started the workspace turn",
      ),
      threadId: execution.threadId,
      turnId: execution.turnId,
      model: execution.model,
    };
    this.store.updateDispatch(running);
    this.activeDispatch = running;
    void this.observeCompletion(running, execution.completion).catch((error: unknown) => {
      console.error("Failed to record Codex dispatch completion", error);
    });
    return createWorkspaceSnapshot(this.store, registered.project, project);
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
        this.store.updateDispatch({
          ...transition(
            current,
            wasCancelled ? "cancelled" : "completed",
            this.now().toISOString(),
            "codex",
            wasCancelled
              ? "Codex ended the turn after cancellation"
              : "Codex completed the approved work",
          ),
          finalResponse: wasCancelled ? null : response.slice(0, 100_000),
          error: null,
        });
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
            wasCancelled
              ? "Codex interrupted the turn"
              : "Codex reported a failed turn",
          ),
          error: wasCancelled ? null : errorMessage(error).slice(0, 4_000),
        });
      }
    } finally {
      if (this.activeDispatch?.id === dispatch.id) {
        this.activeDispatch = null;
      }
      if (!this.shuttingDown) {
        this.publish();
      }
    }
  }

  private currentDispatch(fallback: DispatchRecord): DispatchRecord {
    return this.activeDispatch?.id === fallback.id ? this.activeDispatch : fallback;
  }

  private publish(): void {
    this.listener?.();
  }
}
