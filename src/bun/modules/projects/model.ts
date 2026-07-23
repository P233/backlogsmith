import type { ProjectRecord, WorktreeContext } from "../../../shared/contracts";

export interface RegisteredProject {
  project: ProjectRecord;
  selected: WorktreeContext;
}

export interface ProjectRefreshFailure {
  message: string;
  repositoryId: string;
  repositoryName: string;
}
