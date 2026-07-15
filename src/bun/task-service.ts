import { basename } from "node:path";
import { z } from "zod";
import type {
  ProjectContext,
  WorkspaceSnapshot,
} from "../shared/rpc";
import type { AppStore } from "./app-store";
import { probeProject, type ProjectProbeResult } from "./project-probe";

const projectPathSchema = z.string().trim().min(1).max(4096);
const taskIdSchema = z.string().uuid();
const taskStatusSchema = z.enum(["inbox", "done"]);

const loadWorkspaceSchema = z.object({
  projectPath: projectPathSchema,
});

const createTaskSchema = loadWorkspaceSchema.extend({
  title: z.string().trim().min(1).max(160),
  details: z.string().trim().max(10_000).default(""),
});

const taskMutationSchema = loadWorkspaceSchema.extend({
  id: taskIdSchema,
});

const setTaskStatusSchema = taskMutationSchema.extend({
  status: taskStatusSchema,
});

interface TaskServiceDependencies {
  createId?: () => string;
  now?: () => Date;
  probe?: (projectPath: string) => Promise<ProjectProbeResult>;
}

export class TaskService {
  private readonly createId: () => string;
  private readonly now: () => Date;
  private readonly probe: (projectPath: string) => Promise<ProjectProbeResult>;

  constructor(
    private readonly store: AppStore,
    dependencies: TaskServiceDependencies = {},
  ) {
    this.createId = dependencies.createId ?? (() => crypto.randomUUID());
    this.now = dependencies.now ?? (() => new Date());
    this.probe = dependencies.probe ?? probeProject;
  }

  async load(input: unknown): Promise<WorkspaceSnapshot> {
    const { projectPath } = loadWorkspaceSchema.parse(input);
    return this.snapshot(await this.projectContext(projectPath));
  }

  async create(input: unknown): Promise<WorkspaceSnapshot> {
    const parsed = createTaskSchema.parse(input);
    const project = await this.projectContext(parsed.projectPath);
    const timestamp = this.now().toISOString();
    this.store.createTask({
      id: this.createId(),
      projectPath: project.root,
      title: parsed.title,
      details: parsed.details,
      status: "inbox",
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    return this.snapshot(project);
  }

  async setStatus(input: unknown): Promise<WorkspaceSnapshot> {
    const parsed = setTaskStatusSchema.parse(input);
    const project = await this.projectContext(parsed.projectPath);
    const updated = this.store.setTaskStatus(
      parsed.id,
      project.root,
      parsed.status,
      this.now().toISOString(),
    );
    if (!updated) {
      throw new Error("Task was not found in this repository");
    }
    return this.snapshot(project);
  }

  async delete(input: unknown): Promise<WorkspaceSnapshot> {
    const parsed = taskMutationSchema.parse(input);
    const project = await this.projectContext(parsed.projectPath);
    if (!this.store.deleteTask(parsed.id, project.root)) {
      throw new Error("Task was not found in this repository");
    }
    return this.snapshot(project);
  }

  private async projectContext(projectPath: string): Promise<ProjectContext> {
    const result = await this.probe(projectPath);
    if (result.kind !== "git" || !result.gitRoot || !result.branch || !result.head) {
      throw new Error("BacklogSmith requires a readable Git repository");
    }
    return {
      root: result.gitRoot,
      name: basename(result.gitRoot),
      branch: result.branch,
      head: result.head,
      dirty: result.dirty === true,
    };
  }

  private snapshot(project: ProjectContext): WorkspaceSnapshot {
    return {
      project,
      tasks: this.store.listTasks(project.root),
    };
  }
}
