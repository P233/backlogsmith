import { z } from "zod";
import type { WorkspaceSnapshot } from "../shared/rpc";
import type { AppStore } from "./app-store";
import type { RegisteredProject } from "./project-registry-service";
import { createWorkspaceSnapshot } from "./workspace-snapshot";

const createTaskSchema = z.object({
  content: z.string().trim().min(1).max(20_000),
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
        content: parsed.content,
        status: "inbox",
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      registered.selected.root,
    );
    return this.load(registered);
  }
}
