export type TaskStatus = "inbox" | "done";

export interface TaskItem {
  id: string;
  repositoryId: string;
  content: string;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
}
