import { z } from "zod";
import type { TaskStatus, WorkspaceSnapshot } from "../shared/rpc";
import type { AppStore } from "./app-store";
import type { RegisteredProject } from "./project-registry-service";
import { createWorkspaceSnapshot } from "./workspace-snapshot";

const createTaskSchema = z.object({
  title: z.string().trim().min(1).max(160),
  details: z.string().trim().max(10_000).default(""),
});

const taskMutationSchema = z.object({
  id: z.string().uuid(),
});

const setTaskStatusSchema = taskMutationSchema.extend({
  status: z.enum(["inbox", "done"]),
});

interface TaskServiceDependencies {
  createId?: () => string;
  now?: () => Date;
}

export class TaskService {
  private readonly createId: () => string;
  private readonly now: () => Date;

  constructor(
    private readonly store: AppStore,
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
        title: parsed.title,
        details: parsed.details,
        status: "inbox",
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      registered.selected.root,
    );
    return this.load(registered);
  }

  setStatus(registered: RegisteredProject, input: unknown): WorkspaceSnapshot {
    const parsed = setTaskStatusSchema.parse(input);
    const updated = this.store.setTaskStatus(
      parsed.id,
      registered.project.repository.id,
      parsed.status satisfies TaskStatus,
      this.now().toISOString(),
    );
    if (!updated) {
      throw new Error("Task was not found in this repository");
    }
    return this.load(registered);
  }

  delete(registered: RegisteredProject, input: unknown): WorkspaceSnapshot {
    const parsed = taskMutationSchema.parse(input);
    if (!this.store.deleteTask(parsed.id, registered.project.repository.id)) {
      throw new Error("Task was not found in this repository");
    }
    return this.load(registered);
  }
}
