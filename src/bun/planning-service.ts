import { z } from "zod";
import type {
  PlanRecord,
  PlanningState,
  TaskItem,
  WorkPackage,
  WorktreeContext,
} from "../shared/rpc";
import type { AppStore } from "./app-store";
import type { RegisteredProject } from "./project-registry-service";
import {
  collectRepositoryContext,
  type RepositoryContextSnapshot,
} from "./repository-context";

const planItemSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(4_000),
  prompt: z.string().trim().min(1).max(12_000),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(1_000)).min(1).max(12),
  sourceTaskIds: z.array(z.string().uuid()).min(1).max(200).refine(
    (ids) => new Set(ids).size === ids.length,
    "A planned task contains duplicate source input IDs",
  ),
});

const workPackageSchema = z.object({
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
  tasks: z.array(planItemSchema).min(1).max(20),
});

const generatedPlanSchema = z.object({
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(2_000),
  packages: z.array(workPackageSchema).min(1).max(30),
  risks: z.array(z.string().trim().min(1).max(1_000)).max(20),
});

export interface PlanGeneratorInput {
  project: WorktreeContext;
  tasks: TaskItem[];
  context: RepositoryContextSnapshot;
  completedPackages: Array<{
    commit: string;
    sourceTaskIds: string[];
    title: string;
  }>;
}

export interface PlanGeneratorResult {
  threadId: string;
  model: string;
  output: unknown;
}

export interface PlanGenerator {
  generate(input: PlanGeneratorInput): Promise<PlanGeneratorResult>;
}

interface PlanningServiceDependencies {
  collectContext?: (project: WorktreeContext) => Promise<RepositoryContextSnapshot>;
  createId?: () => string;
  debounceMs?: number;
  now?: () => Date;
}

interface PlanningJob {
  registered: RegisteredProject;
  rerun: boolean;
  running: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

function taskSignature(tasks: TaskItem[]): string {
  return tasks
    .filter((task) => task.status === "inbox")
    .map((task) => `${task.id}:${task.updatedAt}`)
    .sort()
    .join("|");
}

function validatePackages(packages: WorkPackage[], sourceIds: Set<string>): void {
  const packageIds = new Set(packages.map((item) => item.id));
  if (packageIds.size !== packages.length) {
    throw new Error("Codex returned duplicate work package IDs");
  }
  for (const item of packages) {
    if (item.dependsOn.includes(item.id)) {
      throw new Error(`Work package ${item.id} depends on itself`);
    }
    if (item.dependsOn.some((id) => !packageIds.has(id))) {
      throw new Error(`Work package ${item.id} references an unknown dependency`);
    }
    const taskSourceIds = new Set(item.tasks.flatMap((task) => task.sourceTaskIds));
    const packageSourceIds = new Set(item.sourceTaskIds);
    if (
      [...taskSourceIds].some((id) => !packageSourceIds.has(id)) ||
      [...packageSourceIds].some((id) => !taskSourceIds.has(id))
    ) {
      throw new Error(`Work package ${item.id} source IDs do not match its planned tasks`);
    }
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const byId = new Map(packages.map((item) => [item.id, item]));
  const visit = (id: string): void => {
    if (visiting.has(id)) {
      throw new Error("Codex returned a cyclic work package dependency graph");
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

  const plannedIds = new Set(
    packages.flatMap((item) => [
      ...item.sourceTaskIds,
      ...item.tasks.flatMap((task) => task.sourceTaskIds),
    ]),
  );
  if (
    [...plannedIds].some((id) => !sourceIds.has(id)) ||
    [...sourceIds].some((id) => !plannedIds.has(id))
  ) {
    throw new Error("Codex returned a plan whose source input IDs do not match the Inbox");
  }
}

export class PlanningService {
  private readonly collectContext: (project: WorktreeContext) => Promise<RepositoryContextSnapshot>;
  private readonly createId: () => string;
  private readonly debounceMs: number;
  private readonly jobs = new Map<string, PlanningJob>();
  private listener: (() => void) | null = null;
  private readonly now: () => Date;
  private readonly states = new Map<string, PlanningState>();
  private stopped = false;

  constructor(
    private readonly store: AppStore,
    private readonly generator: PlanGenerator,
    dependencies: PlanningServiceDependencies = {},
  ) {
    this.collectContext = dependencies.collectContext ?? collectRepositoryContext;
    this.createId = dependencies.createId ?? (() => crypto.randomUUID());
    this.debounceMs = dependencies.debounceMs ?? 500;
    this.now = dependencies.now ?? (() => new Date());
  }

  setListener(listener: () => void): void {
    this.listener = listener;
  }

  getState(worktreeId: string | null): PlanningState {
    return worktreeId
      ? this.states.get(worktreeId) ?? { status: "idle", requestedAt: null, error: null }
      : { status: "idle", requestedAt: null, error: null };
  }

  request(registered: RegisteredProject): void {
    if (this.stopped) {
      return;
    }
    const worktreeId = registered.selected.worktreeId;
    const requestedAt = this.now().toISOString();
    const existing = this.jobs.get(worktreeId);
    const job: PlanningJob = existing ?? {
      registered,
      rerun: false,
      running: false,
      timer: null,
    };
    job.registered = registered;
    job.rerun = job.running;
    if (job.timer) {
      clearTimeout(job.timer);
    }
    this.jobs.set(worktreeId, job);
    this.states.set(worktreeId, {
      status: job.running ? "running" : "scheduled",
      requestedAt,
      error: null,
    });
    if (!job.running) {
      job.timer = setTimeout(() => {
        job.timer = null;
        void this.run(worktreeId, job);
      }, this.debounceMs);
    }
  }

  stop(): void {
    this.stopped = true;
    for (const job of this.jobs.values()) {
      if (job.timer) {
        clearTimeout(job.timer);
      }
      job.rerun = false;
    }
    this.jobs.clear();
    this.listener = null;
  }

  private async run(worktreeId: string, job: PlanningJob): Promise<void> {
    job.running = true;
    do {
      job.rerun = false;
      this.states.set(worktreeId, {
        status: "running",
        requestedAt: this.states.get(worktreeId)?.requestedAt ?? this.now().toISOString(),
        error: null,
      });
      this.publish();
      try {
        await this.execute(job.registered);
      } catch (error) {
        this.states.set(worktreeId, {
          status: "failed",
          requestedAt: this.states.get(worktreeId)?.requestedAt ?? null,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    } while (job.rerun && !this.stopped);
    job.running = false;
    this.jobs.delete(worktreeId);
    if (this.states.get(worktreeId)?.status !== "failed") {
      this.states.set(worktreeId, {
        status: "idle",
        requestedAt: this.states.get(worktreeId)?.requestedAt ?? null,
        error: null,
      });
    }
    this.publish();
  }

  private async execute(registered: RegisteredProject): Promise<void> {
    const project = registered.selected;
    const tasks = this.store
      .listTasks(project.repositoryId)
      .filter((task) => task.status === "inbox");
    if (tasks.length === 0) {
      return;
    }
    const signature = taskSignature(tasks);
    const taskCharacters = tasks.reduce((total, task) => total + task.content.length, 0);
    if (taskCharacters > 300_000) {
      throw new Error("The Inbox exceeds the 300,000 character planning limit");
    }

    const context = await this.collectContext(project);
    const plans = new Map<string, ReturnType<AppStore["getPlan"]>>();
    const completedPackages = this.store
      .listRepositoryDispatches(project.repositoryId)
      .filter((dispatch) => dispatch.mergedAt !== null && dispatch.mergeCommit !== null)
      .flatMap((dispatch) => {
        const key = `${dispatch.planId}:${dispatch.baseWorktreeId}`;
        if (!plans.has(key)) {
          plans.set(key, this.store.getPlan(dispatch.planId, dispatch.baseWorktreeId));
        }
        const stored = plans.get(key) ?? null;
        const workPackage = stored?.plan.packages.find((item) => item.id === dispatch.packageId);
        return workPackage && dispatch.mergeCommit
          ? [{
              commit: dispatch.mergeCommit,
              sourceTaskIds: workPackage.sourceTaskIds,
              title: workPackage.title,
            }]
          : [];
      });
    const generated = await this.generator.generate({
      project,
      tasks,
      context,
      completedPackages,
    });
    if (this.stopped) {
      return;
    }
    const plan = generatedPlanSchema.parse(generated.output);
    validatePackages(plan.packages, new Set(tasks.map((task) => task.id)));
    if (taskSignature(this.store.listTasks(project.repositoryId)) !== signature) {
      return;
    }

    const record: PlanRecord = {
      schemaVersion: 1,
      id: this.createId(),
      repositoryId: project.repositoryId,
      worktreeId: project.worktreeId,
      worktreePath: project.root,
      repositoryHead: project.head,
      repositoryDirty: project.dirty,
      title: plan.title,
      summary: plan.summary,
      sourceTasks: tasks.map(({ id, content, updatedAt }) => ({ id, content, updatedAt })),
      contextFiles: context.files.map((file) => file.path),
      packages: plan.packages,
      risks: plan.risks,
      model: generated.model,
      createdAt: this.now().toISOString(),
    };
    this.store.recordPlan(record, context, generated.threadId);
  }

  private publish(): void {
    this.listener?.();
  }
}
