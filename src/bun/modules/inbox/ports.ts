import type { TaskItem } from "../../../shared/contracts";
import type { WorkspaceStore } from "../workspace";

export interface InboxStore extends WorkspaceStore {
  createTask(task: TaskItem, sourceWorktreePath: string): void;
}
