import type {
  ProjectRecord,
  WorktreeContext,
  WorkspaceSnapshot,
} from "../../../shared/contracts";
import { isPlanCurrent } from "../planning";
import type { WorkspaceStore } from "./ports";

export function createWorkspaceSnapshot(
  store: WorkspaceStore,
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
