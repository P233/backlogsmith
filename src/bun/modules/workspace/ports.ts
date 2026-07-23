import type {
  ConsultationRecord,
  DispatchRecord,
  PlanRecord,
  TaskItem,
} from "../../../shared/contracts";

export interface WorkspaceStore {
  listPlans(worktreeId: string): PlanRecord[];
  listRepositoryConsultations(repositoryId: string): ConsultationRecord[];
  listRepositoryDispatches(repositoryId: string): DispatchRecord[];
  listTasks(repositoryId: string): TaskItem[];
}
