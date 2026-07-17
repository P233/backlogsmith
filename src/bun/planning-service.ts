import type {
  DispatchRecord,
  PlanRecord,
  PlanningState,
  TaskItem,
  WorkPackage,
  WorktreeContext,
} from "../shared/rpc";
import { isDispatchRetryable } from "../shared/rpc";
import type { AppStore } from "./app-store";
import {
  applyIncrementalPlan,
  generatedPlanSchema,
  incrementalPlanSchema,
  materializeFullPlan,
} from "./plan-revisions";
import type { RegisteredProject } from "./project-registry-service";
import {
  compactRepositoryContext,
  collectRepositoryContext,
  collectRepositoryContextFingerprint,
  fingerprintRepositoryContext,
  type CompactRepositoryContext,
  type RepositoryContextSnapshot,
} from "./repository-context";

const MAX_INCREMENTAL_DEPTH = 10;
const MAX_INCREMENTAL_INPUT_CHARACTERS = 40_000;
const MAX_INCREMENTAL_TASKS = 10;

export interface PlanGeneratorInput {
  project: WorktreeContext;
  tasks: TaskItem[];
  context: RepositoryContextSnapshot;
  basePlan: PlanRecord | null;
  lockedPackages: WorkPackage[];
  completedPackages: Array<{
    commit: string;
    requirementIds: string[];
    sourceTaskIds: string[];
    title: string;
  }>;
}

export interface IncrementalPlanGeneratorInput {
  project: WorktreeContext;
  newTasks: TaskItem[];
  basePlan: PlanRecord;
  candidates: WorkPackage[];
  compactContext: CompactRepositoryContext;
  lockedPackageLogicalIds: string[];
}

export interface PlanGeneratorResult {
  threadId: string;
  model: string;
  output: unknown;
}

export interface PlanGenerator {
  generate(input: PlanGeneratorInput): Promise<PlanGeneratorResult>;
  generateIncremental(input: IncrementalPlanGeneratorInput): Promise<PlanGeneratorResult>;
}

interface PlanningServiceDependencies {
  collectContext?: (project: WorktreeContext) => Promise<RepositoryContextSnapshot>;
  collectContextFingerprint?: (project: WorktreeContext) => Promise<string>;
  createId?: () => string;
  createEntityId?: () => string;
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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function dispatchPlanningSignature(dispatches: DispatchRecord[]): string {
  return dispatches
    .filter((dispatch) =>
      dispatch.mergedAt !== null || !isDispatchRetryable(dispatch)
    )
    .map((dispatch) => [
      dispatch.id,
      dispatch.packageLogicalId,
      dispatch.mergedAt ?? "locked",
      dispatch.mergeCommit ?? "",
    ].join(":"))
    .sort()
    .join("|");
}

function words(value: string): Set<string> {
  return new Set(
    value
      .toLocaleLowerCase()
      .match(/[\p{L}\p{N}_-]{3,}/gu) ?? [],
  );
}

function selectCandidatePackages(
  plan: PlanRecord,
  tasks: TaskItem[],
): WorkPackage[] {
  const taskWords = words(tasks.map((item) => item.content).join("\n"));
  return plan.packages
    .map((workPackage, index) => {
      const packageWords = words([
        workPackage.title,
        workPackage.summary,
        ...workPackage.likelyFiles,
        ...workPackage.tasks.flatMap((item) => [item.title, item.description]),
      ].join("\n"));
      const score = [...taskWords].reduce(
        (total, word) => total + (packageWords.has(word) ? 1 : 0),
        0,
      );
      return { index, score, workPackage };
    })
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, 3)
    .map((item) => item.workPackage);
}

export class PlanningService {
  private readonly collectContext: (project: WorktreeContext) => Promise<RepositoryContextSnapshot>;
  private readonly collectContextFingerprint: (project: WorktreeContext) => Promise<string>;
  private readonly createEntityId: () => string;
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
    this.collectContextFingerprint = dependencies.collectContextFingerprint ??
      collectRepositoryContextFingerprint;
    this.createEntityId = dependencies.createEntityId ?? (() => crypto.randomUUID());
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

    const basePlan = this.store.listPlans(project.worktreeId)[0] ?? null;
    const storedBasePlan = basePlan
      ? this.store.getPlan(basePlan.id, project.worktreeId)
      : null;
    let context: RepositoryContextSnapshot;
    if (basePlan?.contextFingerprint && storedBasePlan) {
      let currentFingerprint: string | null = null;
      try {
        currentFingerprint = await this.collectContextFingerprint(project);
      } catch {
        currentFingerprint = null;
      }
      context = currentFingerprint === basePlan.contextFingerprint
        ? storedBasePlan.context
        : await this.collectContext(project);
    } else {
      context = await this.collectContext(project);
    }
    if (this.stopped) {
      return;
    }
    const contextFingerprint = fingerprintRepositoryContext(context);
    const currentProject: WorktreeContext = {
      ...project,
      branch: context.project.branch,
      head: context.project.head,
      dirty: context.project.dirty,
    };
    const storedProject = this.store.getProject(project.repositoryId);
    const storedWorktree = storedProject?.worktrees.find(
      (worktree) => worktree.id === project.worktreeId,
    );
    if (
      storedProject &&
      storedWorktree &&
      (
        storedWorktree.branch !== currentProject.branch ||
        storedWorktree.head !== currentProject.head ||
        storedWorktree.dirty !== currentProject.dirty
      )
    ) {
      this.store.saveProject({
        ...storedProject,
        worktrees: storedProject.worktrees.map((worktree) =>
          worktree.id === currentProject.worktreeId
            ? {
                ...worktree,
                branch: currentProject.branch,
                head: currentProject.head,
                dirty: currentProject.dirty,
              }
            : worktree
        ),
      });
    }
    const repositoryDispatches = this.store.listRepositoryDispatchLifecycle(
      project.repositoryId,
    );
    const initialDispatchSignature = dispatchPlanningSignature(repositoryDispatches);
    const lockedPackageLogicalIds = new Set(
      repositoryDispatches
        .filter((dispatch) =>
          dispatch.mergedAt === null &&
          !isDispatchRetryable(dispatch)
        )
        .map((dispatch) => dispatch.packageLogicalId),
    );
    const retiredPackageLogicalIds = new Set(
      repositoryDispatches
        .filter((dispatch) => dispatch.mergedAt !== null)
        .map((dispatch) => dispatch.packageLogicalId),
    );
    const plans = new Map<string, ReturnType<AppStore["getPlan"]>>();
    const currentSourceIds = new Set(tasks.map((task) => task.id));
    const completedPackages = repositoryDispatches
      .filter((dispatch) => dispatch.mergedAt !== null && dispatch.mergeCommit !== null)
      .flatMap((dispatch) => {
        const key = `${dispatch.planId}:${dispatch.baseWorktreeId}`;
        if (!plans.has(key)) {
          plans.set(key, this.store.getPlan(dispatch.planId, dispatch.baseWorktreeId));
        }
        const stored = plans.get(key) ?? null;
        const workPackage = stored?.plan.packages.find(
          (item) => item.logicalId === dispatch.packageLogicalId,
        );
        return workPackage &&
            dispatch.mergeCommit &&
            workPackage.sourceTaskIds.some((id) => currentSourceIds.has(id))
          ? [{
              commit: dispatch.mergeCommit,
              requirementIds: workPackage.requirementIds,
              sourceTaskIds: workPackage.sourceTaskIds,
              title: workPackage.title,
            }]
          : [];
      });
    const baseSources = new Map(
      basePlan?.sourceTasks.map((task) => [task.id, task.updatedAt]) ?? [],
    );
    const taskVersions = new Map(tasks.map((task) => [task.id, task.updatedAt]));
    const newTasks = tasks.filter((task) => !baseSources.has(task.id));
    const hasOnlyAdditions = basePlan !== null &&
      basePlan.sourceTasks.every((task) => taskVersions.get(task.id) === task.updatedAt) &&
      basePlan.sourceTasks.length + newTasks.length === tasks.length;
    const canIncrement = basePlan !== null &&
      basePlan.contextFingerprint === contextFingerprint &&
      basePlan.incrementalDepth < MAX_INCREMENTAL_DEPTH &&
      hasOnlyAdditions &&
      newTasks.length > 0 &&
      newTasks.length <= MAX_INCREMENTAL_TASKS &&
      newTasks.reduce((total, task) => total + task.content.length, 0) <=
        MAX_INCREMENTAL_INPUT_CHARACTERS;

    let record: PlanRecord | null = null;
    let threadId = "";
    if (canIncrement) {
      const generated = await this.generator.generateIncremental({
        project: currentProject,
        newTasks,
        basePlan,
        candidates: selectCandidatePackages(basePlan, newTasks),
        compactContext: compactRepositoryContext(context),
        lockedPackageLogicalIds: [...lockedPackageLogicalIds],
      });
      if (this.stopped) {
        return;
      }
      try {
        const patch = incrementalPlanSchema.parse(generated.output);
        if (patch.decision === "patch") {
          record = applyIncrementalPlan({
            basePlan,
            contextFiles: context.files.map((file) => file.path),
            contextFingerprint,
            createId: this.createEntityId,
            createdAt: this.now().toISOString(),
            lockedPackageLogicalIds,
            model: generated.model,
            newTasks,
            patch,
            planId: this.createId(),
            project: currentProject,
          });
          threadId = generated.threadId;
        }
      } catch (error) {
        console.warn(
          `Incremental planning fell back to a full reconciliation: ${errorMessage(error)}`,
        );
        record = null;
      }
    }
    if (!record) {
      if (this.stopped) {
        return;
      }
      const lockedPackages = (basePlan?.packages ?? []).filter((workPackage) =>
        lockedPackageLogicalIds.has(workPackage.logicalId) &&
        workPackage.sourceTaskIds.every((id) => currentSourceIds.has(id))
      );
      const effectiveLockedPackageLogicalIds = new Set(
        lockedPackages.map((workPackage) => workPackage.logicalId),
      );
      const nonReusablePackageLogicalIds = new Set([
        ...retiredPackageLogicalIds,
        ...[...lockedPackageLogicalIds].filter(
          (logicalId) => !effectiveLockedPackageLogicalIds.has(logicalId),
        ),
      ]);
      const generated = await this.generator.generate({
        project: currentProject,
        tasks,
        context,
        basePlan,
        lockedPackages,
        completedPackages,
      });
      const plan = generatedPlanSchema.parse(generated.output);
      record = materializeFullPlan({
        basePlan,
        contextFiles: context.files.map((file) => file.path),
        contextFingerprint,
        createId: this.createEntityId,
        createdAt: this.now().toISOString(),
        generated: plan,
        lockedPackageLogicalIds: effectiveLockedPackageLogicalIds,
        model: generated.model,
        nonReusablePackageLogicalIds,
        planId: this.createId(),
        project: currentProject,
        tasks,
      });
      threadId = generated.threadId;
    }
    if (this.stopped) {
      return;
    }
    if (taskSignature(this.store.listTasks(project.repositoryId)) !== signature) {
      return;
    }
    if (
      dispatchPlanningSignature(
        this.store.listRepositoryDispatchLifecycle(project.repositoryId),
      ) !== initialDispatchSignature
    ) {
      this.request(registered);
      return;
    }
    let latestContextFingerprint: string;
    try {
      latestContextFingerprint = await this.collectContextFingerprint(project);
    } catch {
      latestContextFingerprint = fingerprintRepositoryContext(
        await this.collectContext(project),
      );
    }
    if (this.stopped) {
      return;
    }
    if (latestContextFingerprint !== contextFingerprint) {
      this.request(registered);
      return;
    }
    this.store.recordPlan(record, context, threadId);
  }

  private publish(): void {
    this.listener?.();
  }
}
