import { z } from "zod";
import type {
  PlanRecord,
  TaskItem,
  WorkspaceSnapshot,
  WorktreeContext,
} from "../shared/rpc";
import type { AppStore } from "./app-store";
import type { RegisteredProject } from "./project-registry-service";
import {
  collectRepositoryContext,
  type RepositoryContextSnapshot,
} from "./repository-context";
import { createWorkspaceSnapshot } from "./workspace-snapshot";

const createPlanSchema = z.object({
  taskIds: z.array(z.string().uuid()).min(1).max(30).refine(
    (ids) => new Set(ids).size === ids.length,
    "Task selection contains duplicate IDs",
  ),
});

const generatedPlanSchema = z.object({
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(2_000),
  items: z.array(
    z.object({
      title: z.string().trim().min(1).max(160),
      description: z.string().trim().min(1).max(4_000),
      prompt: z.string().trim().min(1).max(12_000),
      acceptanceCriteria: z.array(z.string().trim().min(1).max(1_000)).min(1).max(12),
      sourceTaskIds: z.array(z.string().uuid()).min(1).max(30).refine(
        (ids) => new Set(ids).size === ids.length,
        "A plan item contains duplicate source task IDs",
      ),
    }),
  ).min(1).max(30),
  risks: z.array(z.string().trim().min(1).max(1_000)).max(20),
});

export interface PlanGeneratorInput {
  project: WorktreeContext;
  tasks: TaskItem[];
  context: RepositoryContextSnapshot;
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
  now?: () => Date;
}

export class PlanningService {
  private activeRun: Promise<WorkspaceSnapshot> | null = null;
  private readonly collectContext: (project: WorktreeContext) => Promise<RepositoryContextSnapshot>;
  private readonly createId: () => string;
  private readonly now: () => Date;

  constructor(
    private readonly store: AppStore,
    private readonly generator: PlanGenerator,
    dependencies: PlanningServiceDependencies = {},
  ) {
    this.collectContext = dependencies.collectContext ?? collectRepositoryContext;
    this.createId = dependencies.createId ?? (() => crypto.randomUUID());
    this.now = dependencies.now ?? (() => new Date());
  }

  create(registered: RegisteredProject, input: unknown): Promise<WorkspaceSnapshot> {
    if (this.activeRun) {
      return Promise.reject(new Error("A planning run is already in progress"));
    }
    this.activeRun = this.execute(registered, input).finally(() => {
      this.activeRun = null;
    });
    return this.activeRun;
  }

  private async execute(
    registered: RegisteredProject,
    input: unknown,
  ): Promise<WorkspaceSnapshot> {
    const parsed = createPlanSchema.parse(input);
    const project = registered.selected;
    const selectedIds = new Set(parsed.taskIds);
    const tasks = this.store
      .listTasks(project.repositoryId)
      .filter((task) => selectedIds.has(task.id));
    if (tasks.length !== selectedIds.size) {
      throw new Error("One or more selected tasks no longer exist in this repository");
    }
    if (tasks.some((task) => task.status !== "inbox")) {
      throw new Error("Only Inbox tasks can be organized into a plan");
    }
    const taskCharacters = tasks.reduce(
      (total, task) => total + task.title.length + task.details.length,
      0,
    );
    if (taskCharacters > 100_000) {
      throw new Error("Selected tasks exceed the 100,000 character planning limit");
    }

    const context = await this.collectContext(project);
    const generated = await this.generator.generate({ project, tasks, context });
    const plan = generatedPlanSchema.parse(generated.output);
    const plannedTaskIds = new Set(plan.items.flatMap((item) => item.sourceTaskIds));
    if (
      [...plannedTaskIds].some((id) => !selectedIds.has(id)) ||
      [...selectedIds].some((id) => !plannedTaskIds.has(id))
    ) {
      throw new Error("Codex returned a plan whose source task IDs do not match the selection");
    }

    const record: PlanRecord = {
      id: this.createId(),
      repositoryId: project.repositoryId,
      worktreeId: project.worktreeId,
      worktreePath: project.root,
      repositoryHead: project.head,
      repositoryDirty: project.dirty,
      title: plan.title,
      summary: plan.summary,
      sourceTasks: tasks.map(({ id, title, details }) => ({ id, title, details })),
      contextFiles: context.files.map((file) => file.path),
      items: plan.items,
      risks: plan.risks,
      model: generated.model,
      createdAt: this.now().toISOString(),
    };
    this.store.recordPlan(record, context, generated.threadId);
    return createWorkspaceSnapshot(this.store, registered.project, project);
  }
}
