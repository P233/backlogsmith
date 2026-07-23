import type { ConsultationRecord } from "../consultation";
import type { DispatchRecord } from "../dispatch";
import type { TaskItem } from "../inbox";
import type { PlanRecord, PlanningState } from "../planning";
import type {
  DiscoveredProject,
  ProjectCatalogState,
  ProjectRecord,
  RepositoryRecord,
  WorktreeContext,
  WorktreeRecord,
} from "../projects";

export interface WorkspaceSnapshot {
  repository: RepositoryRecord;
  worktrees: WorktreeRecord[];
  project: WorktreeContext;
  tasks: TaskItem[];
  currentPlan: PlanRecord | null;
  dispatches: DispatchRecord[];
  consultations: ConsultationRecord[];
}

export interface ApplicationSnapshot {
  projectCatalog: ProjectCatalogState;
  discoveredProjects: DiscoveredProject[];
  projects: ProjectRecord[];
  selectedRepositoryId: string | null;
  selectedWorktreeId: string | null;
  workspace: WorkspaceSnapshot | null;
  planning: PlanningState;
  activeDispatches: DispatchRecord[];
  activeReviewCount: number;
  activeConsultationCount: number;
}
