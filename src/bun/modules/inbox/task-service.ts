import { z } from "zod";
import type { WorkspaceSnapshot } from "../../../shared/contracts";
import { createWorkspaceSnapshot } from "../workspace";
import type { RegisteredProject } from "../projects";
import type { InboxStore } from "./ports";

const taskIdSchema = z.string().uuid();
const taskContentSchema = z.string().trim().min(1).max(20_000);

const createTaskSchema = z.object({
  content: taskContentSchema,
});

const updateTaskSchema = z.object({
  taskId: taskIdSchema,
  content: taskContentSchema,
});

const setTaskStatusSchema = z.object({
  taskId: taskIdSchema,
  status: z.enum(["inbox", "done"]),
});

const deleteTaskSchema = z.object({
  taskId: taskIdSchema,
});

const LOCKED_TASK_MESSAGE =
  "This entry is being built by a dispatched package. Cancel or finish that package first.";

interface TaskServiceDependencies {
  createId?: () => string;
  now?: () => Date;
}

export class TaskService {
  private readonly createId: () => string;
  private readonly now: () => Date;

  constructor(
    private readonly store: InboxStore,
    dependencies: TaskServiceDependencies = {},
  ) {
    this.createId = dependencies.createId ?? (() => crypto.randomUUID());
    this.now = dependencies.now ?? (() => new Date());
  }

  load({ project, selected }: RegisteredProject): WorkspaceSnapshot {
    return createWorkspaceSnapshot(this.store, project, selected);
  }

  create(registered: RegisteredProject, input: unknown): WorkspaceSnapshot {
    const parsed = createTaskSchema.parse(input);
    const timestamp = this.now().toISOString();
    this.store.createTask(
      {
        id: this.createId(),
        repositoryId: registered.project.repository.id,
        content: parsed.content,
        status: "inbox",
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      registered.selected.root,
    );
    return this.load(registered);
  }

  update(registered: RegisteredProject, input: unknown): WorkspaceSnapshot {
    const { taskId, content } = updateTaskSchema.parse(input);
    if (
      !this.store.updateTask(
        taskId,
        registered.project.repository.id,
        content,
        this.now().toISOString(),
      )
    ) {
      throw new Error("Task was not found in the selected repository");
    }
    return this.load(registered);
  }

  setStatus(
    registered: RegisteredProject,
    input: unknown,
    lockedTaskIds: ReadonlySet<string> = new Set(),
  ): WorkspaceSnapshot {
    const { taskId, status } = setTaskStatusSchema.parse(input);
    if (status === "done" && lockedTaskIds.has(taskId)) {
      throw new Error(LOCKED_TASK_MESSAGE);
    }
    if (
      !this.store.setTaskStatus(
        taskId,
        registered.project.repository.id,
        status,
        this.now().toISOString(),
      )
    ) {
      throw new Error("Task was not found in the selected repository");
    }
    return this.load(registered);
  }

  remove(
    registered: RegisteredProject,
    input: unknown,
    lockedTaskIds: ReadonlySet<string> = new Set(),
  ): WorkspaceSnapshot {
    const { taskId } = deleteTaskSchema.parse(input);
    if (lockedTaskIds.has(taskId)) {
      throw new Error(LOCKED_TASK_MESSAGE);
    }
    if (!this.store.deleteTask(taskId, registered.project.repository.id)) {
      throw new Error("Task was not found in the selected repository");
    }
    return this.load(registered);
  }
}
