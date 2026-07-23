export interface PlanSourceTask {
  id: string;
  content: string;
  updatedAt: string;
}

export interface PlanRequirement {
  id: string;
  sourceTaskId: string;
  title: string;
  description: string;
}

export interface PlanItem {
  id: string;
  title: string;
  description: string;
  prompt: string;
  acceptanceCriteria: string[];
  requirementIds: string[];
  sourceTaskIds: string[];
}

export type PackageExecutionMode = "sequential" | "parallel";

export interface WorkPackage {
  id: string;
  logicalId: string;
  title: string;
  summary: string;
  commitMessage: string;
  executionMode: PackageExecutionMode;
  dependsOn: string[];
  requirementIds: string[];
  sourceTaskIds: string[];
  likelyFiles: string[];
  tasks: PlanItem[];
}

export type PlanGenerationMode = "full" | "incremental" | "manual";

export interface PlanRecord {
  schemaVersion: 2;
  id: string;
  parentPlanId: string | null;
  generationMode: PlanGenerationMode;
  contextFingerprint: string;
  incrementalDepth: number;
  repositoryId: string;
  worktreeId: string;
  worktreePath: string;
  repositoryHead: string;
  repositoryDirty: boolean;
  title: string;
  summary: string;
  sourceTasks: PlanSourceTask[];
  requirements: PlanRequirement[];
  contextFiles: string[];
  packages: WorkPackage[];
  risks: string[];
  model: string;
  createdAt: string;
}

export type PlanningStatus = "idle" | "scheduled" | "running" | "failed";

export interface PlanningPlacement {
  packageIndex: number;
  packageLogicalId: string;
  packageTitle: string;
  createdPackage: boolean;
}

export interface PlanningChange {
  taskId: string;
  taskPreview: string;
  placements: PlanningPlacement[];
}

export interface PlanningResult {
  completedAt: string;
  generationMode: PlanGenerationMode;
  packageCount: number;
  changes: PlanningChange[];
}

export interface PlanningState {
  status: PlanningStatus;
  requestedAt: string | null;
  error: string | null;
  lastResult: PlanningResult | null;
}
