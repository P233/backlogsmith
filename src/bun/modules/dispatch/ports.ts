import type {
  DispatchRecord,
  RepositoryContextSnapshot,
  WorktreeContext,
} from "../../../shared/contracts";
import type { StoredPlan } from "../planning";
import type { WorkspaceStore } from "../workspace";

export interface DispatchRepositoryContext {
  collectContext(project: WorktreeContext): Promise<RepositoryContextSnapshot>;
}

export interface DispatchStore extends WorkspaceStore {
  completeTask(id: string, repositoryId: string, updatedAt: string): boolean;
  getDispatch(dispatchId: string): DispatchRecord | null;
  getPlan(id: string, worktreeId: string): StoredPlan | null;
  interruptActiveDispatches(updatedAt: string, message: string): number;
  interruptRunningReviews(updatedAt: string, message: string): number;
  listRepositoryDispatchLifecycle(repositoryId: string): DispatchRecord[];
  listStartupCleanupDispatches(): DispatchRecord[];
  recordDispatch(dispatch: DispatchRecord): void;
  updateDispatch(dispatch: DispatchRecord): boolean;
}
