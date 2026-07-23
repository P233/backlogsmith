import type {
  CompactRepositoryContext,
  DispatchRecord,
  PlanRecord,
  PlanningResult,
  PlanningState,
  RepositoryContextSnapshot,
  TaskItem,
  WorkPackage,
  WorktreeContext,
} from "../../../shared/contracts";
import { isDispatchRetryable } from "../../../shared/contracts";
import {
  applyIncrementalPlan,
  generatedPlanSchema,
  incrementalPlanSchema,
  materializeFullPlan,
  validatePlanRecord,
} from "./plan-revisions";
import type { RegisteredProject } from "../projects";
import type {
  PlanningRepositoryContext,
  PlanningStore,
} from "./ports";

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

interface PlanningServiceDependencies extends PlanningRepositoryContext {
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

export interface PlanItemUpdateInput {
  acceptanceCriteria: string[];
  packageLogicalId: string;
  planId: string;
  planItemId: string;
  prompt: string;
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

function planningResult(
  basePlan: PlanRecord | null,
  plan: PlanRecord,
  tasks: TaskItem[],
  completedAt: string,
): PlanningResult {
  const existingSourceIds = new Set(basePlan?.sourceTasks.map((task) => task.id) ?? []);
  const existingPackageIds = new Set(
    basePlan?.packages.map((workPackage) => workPackage.logicalId) ?? [],
  );
  return {
    completedAt,
    generationMode: plan.generationMode,
    packageCount: plan.packages.length,
    changes: tasks
      .filter((task) => !existingSourceIds.has(task.id))
      .map((task) => ({
        taskId: task.id,
        taskPreview: task.content.replace(/\s+/g, " ").trim().slice(0, 100),
        placements: plan.packages.flatMap((workPackage, packageIndex) =>
          workPackage.sourceTaskIds.includes(task.id)
            ? [{
                packageIndex,
                packageLogicalId: workPackage.logicalId,
                packageTitle: workPackage.title,
                createdPackage: !existingPackageIds.has(workPackage.logicalId),
              }]
            : []
        ),
      })),
  };
}

export class PlanningService {
  private readonly collectContext: (project: WorktreeContext) => Promise<RepositoryContextSnapshot>;
  private readonly collectContextFingerprint: (project: WorktreeContext) => Promise<string>;
  private readonly compactContext: PlanningRepositoryContext["compactContext"];
  private readonly createEntityId: () => string;
  private readonly createId: () => string;
  private readonly debounceMs: number;
  private readonly jobs = new Map<string, PlanningJob>();
  private listener: (() => void) | null = null;
  private readonly now: () => Date;
  private readonly fingerprintContext: PlanningRepositoryContext["fingerprintContext"];
  private readonly states = new Map<string, PlanningState>();
  private stopped = false;

  constructor(
    private readonly store: PlanningStore,
    private readonly generator: PlanGenerator,
    dependencies: PlanningServiceDependencies,
  ) {
    this.collectContext = dependencies.collectContext;
    this.collectContextFingerprint = dependencies.collectContextFingerprint;
    this.compactContext = dependencies.compactContext;
    this.createEntityId = dependencies.createEntityId ?? (() => crypto.randomUUID());
    this.createId = dependencies.createId ?? (() => crypto.randomUUID());
    this.debounceMs = dependencies.debounceMs ?? 500;
    this.fingerprintContext = dependencies.fingerprintContext;
    this.now = dependencies.now ?? (() => new Date());
  }

  setListener(listener: () => void): void {
    this.listener = listener;
  }

  getState(worktreeId: string | null): PlanningState {
    return worktreeId
      ? this.states.get(worktreeId) ?? {
          status: "idle",
          requestedAt: null,
          error: null,
          lastResult: null,
        }
      : { status: "idle", requestedAt: null, error: null, lastResult: null };
  }

  isActive(): boolean {
    return this.jobs.size > 0;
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
      lastResult: null,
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

  lockedSourceTaskIds(registered: RegisteredProject): ReadonlySet<string> {
    const currentPlan =
      this.store.listPlans(registered.selected.worktreeId)[0] ?? null;
    if (!currentPlan) {
      return new Set();
    }
    const lockedPackageLogicalIds = new Set(
      this.store
        .listRepositoryDispatchLifecycle(registered.selected.repositoryId)
        .filter(
          (dispatch) =>
            dispatch.mergedAt === null && !isDispatchRetryable(dispatch),
        )
        .map((dispatch) => dispatch.packageLogicalId),
    );
    const locked = new Set<string>();
    for (const workPackage of currentPlan.packages) {
      if (lockedPackageLogicalIds.has(workPackage.logicalId)) {
        for (const id of workPackage.sourceTaskIds) {
          locked.add(id);
        }
      }
    }
    return locked;
  }

  updatePlanItem(
    registered: RegisteredProject,
    input: PlanItemUpdateInput,
  ): PlanRecord {
    const project = registered.selected;
    const state = this.getState(project.worktreeId);
    if (state.status === "scheduled" || state.status === "running") {
      throw new Error("Wait for the current plan reorganization to finish");
    }
    const current = this.store.listPlans(project.worktreeId)[0] ?? null;
    if (!current || current.id !== input.planId) {
      throw new Error("The plan changed before this task update was saved");
    }
    const packageIndex = current.packages.findIndex(
      (workPackage) => workPackage.logicalId === input.packageLogicalId,
    );
    if (packageIndex < 0) {
      throw new Error("The selected package is no longer in the current plan");
    }
    if (this.store.listRepositoryDispatchLifecycle(project.repositoryId).some(
      (dispatch) => dispatch.packageLogicalId === input.packageLogicalId,
    )) {
      throw new Error("A dispatched package must be revised through its review workflow");
    }
    const workPackage = current.packages[packageIndex]!;
    const itemIndex = workPackage.tasks.findIndex((item) => item.id === input.planItemId);
    if (itemIndex < 0) {
      throw new Error("The selected task is no longer in this package");
    }
    const currentItem = workPackage.tasks[itemIndex]!;
    if (
      currentItem.prompt === input.prompt &&
      currentItem.acceptanceCriteria.length === input.acceptanceCriteria.length &&
      currentItem.acceptanceCriteria.every(
        (criterion, index) => criterion === input.acceptanceCriteria[index],
      )
    ) {
      return current;
    }
    const stored = this.store.getPlan(current.id, project.worktreeId);
    if (!stored) {
      throw new Error("The current plan context is unavailable");
    }
    const packages = [...current.packages];
    const tasks = [...workPackage.tasks];
    tasks[itemIndex] = {
      ...currentItem,
      prompt: input.prompt,
      acceptanceCriteria: input.acceptanceCriteria,
    };
    packages[packageIndex] = { ...workPackage, tasks };
    const revised: PlanRecord = {
      ...current,
      id: this.createId(),
      parentPlanId: current.id,
      generationMode: "manual",
      packages,
      createdAt: this.now().toISOString(),
    };
    validatePlanRecord(revised);
    this.store.recordPlan(revised, stored.context, stored.threadId);
    this.states.set(project.worktreeId, {
      status: "idle",
      requestedAt: state.requestedAt,
      error: null,
      lastResult: null,
    });
    this.publish();
    return revised;
  }

  private async run(worktreeId: string, job: PlanningJob): Promise<void> {
    job.running = true;
    let lastResult: PlanningResult | null = null;
    do {
      job.rerun = false;
      this.states.set(worktreeId, {
        status: "running",
        requestedAt: this.states.get(worktreeId)?.requestedAt ?? this.now().toISOString(),
        error: null,
        lastResult: null,
      });
      this.publish();
      try {
        lastResult = await this.execute(job.registered) ?? lastResult;
      } catch (error) {
        this.states.set(worktreeId, {
          status: "failed",
          requestedAt: this.states.get(worktreeId)?.requestedAt ?? null,
          error: error instanceof Error ? error.message : String(error),
          lastResult: null,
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
        lastResult,
      });
    }
    this.publish();
  }

  private async execute(registered: RegisteredProject): Promise<PlanningResult | null> {
    const project = registered.selected;
    const tasks = this.store
      .listTasks(project.repositoryId)
      .filter((task) => task.status === "inbox");
    if (tasks.length === 0) {
      return null;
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
      return null;
    }
    const contextFingerprint = this.fingerprintContext(context);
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
    const plans = new Map<string, ReturnType<PlanningStore["getPlan"]>>();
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
        compactContext: this.compactContext(context),
        lockedPackageLogicalIds: [...lockedPackageLogicalIds],
      });
      if (this.stopped) {
        return null;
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
        return null;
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
      return null;
    }
    if (taskSignature(this.store.listTasks(project.repositoryId)) !== signature) {
      return null;
    }
    if (
      dispatchPlanningSignature(
        this.store.listRepositoryDispatchLifecycle(project.repositoryId),
      ) !== initialDispatchSignature
    ) {
      this.request(registered);
      return null;
    }
    let latestContextFingerprint: string;
    try {
      latestContextFingerprint = await this.collectContextFingerprint(project);
    } catch {
      latestContextFingerprint = this.fingerprintContext(
        await this.collectContext(project),
      );
    }
    if (this.stopped) {
      return null;
    }
    if (latestContextFingerprint !== contextFingerprint) {
      this.request(registered);
      return null;
    }
    this.store.recordPlan(record, context, threadId);
    return planningResult(basePlan, record, tasks, record.createdAt);
  }

  private publish(): void {
    this.listener?.();
  }
}
