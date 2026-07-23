import type { TaskItem, TaskStatus } from "../../../shared/contracts";
import type { WorkspaceStore } from "../workspace";

export interface InboxStore extends WorkspaceStore {
  createTask(task: TaskItem, sourceWorktreePath: string): void;
  updateTask(
    id: string,
    repositoryId: string,
    content: string,
    updatedAt: string,
  ): boolean;
  setTaskStatus(
    id: string,
    repositoryId: string,
    status: TaskStatus,
    updatedAt: string,
  ): boolean;
  deleteTask(id: string, repositoryId: string): boolean;
}
