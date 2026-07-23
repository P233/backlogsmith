import type {
  CompactRepositoryContext,
  DispatchRecord,
  PlanRecord,
  ProjectRecord,
  RepositoryContextSnapshot,
  TaskItem,
  WorktreeContext,
} from "../../../shared/contracts";

export interface PlanningRepositoryContext {
  collectContext(project: WorktreeContext): Promise<RepositoryContextSnapshot>;
  collectContextFingerprint(project: WorktreeContext): Promise<string>;
  compactContext(context: RepositoryContextSnapshot): CompactRepositoryContext;
  fingerprintContext(context: RepositoryContextSnapshot): string;
}

export interface StoredPlan {
  context: RepositoryContextSnapshot;
  plan: PlanRecord;
  threadId: string;
}

export interface PlanningStore {
  getPlan(id: string, worktreeId: string): StoredPlan | null;
  getProject(repositoryId: string): ProjectRecord | null;
  listPlans(worktreeId: string): PlanRecord[];
  listRepositoryDispatchLifecycle(repositoryId: string): DispatchRecord[];
  listTasks(repositoryId: string): TaskItem[];
  recordPlan(plan: PlanRecord, context: unknown, threadId: string): void;
  saveProject(project: ProjectRecord): void;
}
