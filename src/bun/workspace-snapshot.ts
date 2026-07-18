import type {
  ProjectRecord,
  WorktreeContext,
  WorkspaceSnapshot,
} from "../shared/rpc";
import type { AppStore } from "./app-store";
import { isPlanCurrent } from "./plan-eligibility";

export function createWorkspaceSnapshot(
  store: AppStore,
  projectRecord: ProjectRecord,
  project: WorktreeContext,
): WorkspaceSnapshot {
  const tasks = store.listTasks(project.repositoryId);
  const plans = store.listPlans(project.worktreeId);
  const currentPlan = plans.find((plan) => isPlanCurrent(plan, tasks, project)) ?? null;
  return {
    repository: projectRecord.repository,
    worktrees: projectRecord.worktrees,
    project,
    tasks,
    currentPlan,
    dispatches: store.listRepositoryDispatches(project.repositoryId),
    consultations: store.listRepositoryConsultations(project.repositoryId),
  };
}
