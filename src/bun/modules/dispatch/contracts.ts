import type {
  AgentOutcome,
  DispatchActivityEvent,
  DispatchFeedback,
  DispatchRecord,
  DispatchTaskResult,
  ExecutionModelOption,
  MergePreparation,
  MergeStatus,
  PlanRecord,
  ReviewCriterionVerdict,
  ReviewGapKind,
  ReviewRecommendation,
  WorkPackage,
  WorktreeContext,
} from "../../../shared/contracts";
import type { RegisteredProject } from "../projects";

export interface DispatchExecutorInput {
  model: string;
  reasoningEffort: string;
  onActivity: (activity: DispatchActivityUpdate) => void;
  project: WorktreeContext;
  plan: PlanRecord;
  workPackage: WorkPackage;
}

export interface DispatchRevisionExecutorInput {
  onActivity: (activity: DispatchActivityUpdate) => void;
  dispatch: DispatchRecord;
  feedback: DispatchFeedback[];
}

export interface DispatchExecution {
  threadId: string;
  turnId: string;
  model: string;
  completion: Promise<DispatchCompletion>;
}

export interface DispatchActivityUpdate {
  at: string;
  detail: string | null;
  id: string;
  kind: DispatchActivityEvent["kind"];
  status: DispatchActivityEvent["status"];
  title: string;
}

export interface DispatchCompletion {
  outcome: AgentOutcome;
  summary: string;
  validation: string[];
  risks: string[];
  taskResults: DispatchTaskResult[];
}

export interface DispatchExecutor {
  readonly providerId: string;
  beginShutdown(): void;
  listModels?(): Promise<ExecutionModelOption[]>;
  prepare?(model: string, reasoningEffort: string): Promise<void>;
  start(input: DispatchExecutorInput): Promise<DispatchExecution>;
  revise?(input: DispatchRevisionExecutorInput): Promise<DispatchExecution>;
  prepareThreadForViewing?(dispatch: DispatchRecord): Promise<void>;
  cancel?(threadId: string, turnId: string): Promise<void>;
}

export class DispatchStartUncertainError extends Error {
  constructor(
    readonly threadId: string,
    message: string,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = "DispatchStartUncertainError";
  }
}

export interface ReviewCriterionResult {
  criterionId: string;
  verdict: ReviewCriterionVerdict;
  evidence: string[];
  gap: string | null;
  gapKind: ReviewGapKind | null;
}

export interface DispatchReviewCompletion {
  summary: string;
  recommendation: ReviewRecommendation;
  criteria: ReviewCriterionResult[];
  changedFiles: string[];
  validation: string[];
  gaps: string[];
  risks: string[];
}

export interface DispatchReviewExecution {
  threadId: string;
  model: string;
  completion: Promise<DispatchReviewCompletion>;
}

export interface DispatchReviewerInput {
  dispatch: DispatchRecord;
}

export interface DispatchReviewer {
  beginShutdown(): void;
  start(input: DispatchReviewerInput): Promise<DispatchReviewExecution>;
}

export interface DispatchWorktreeManager {
  create(
    base: RegisteredProject,
    plan: PlanRecord,
    workPackage: WorkPackage,
    dispatchId: string,
  ): Promise<{ branch: string; registered: RegisteredProject }>;
  discard(
    base: RegisteredProject,
    managed: { branch: string; registered: RegisteredProject },
  ): Promise<void>;
  cleanupPersisted(dispatch: DispatchRecord): Promise<void>;
  evaluate(dispatch: DispatchRecord): Promise<{ detail: string; status: MergeStatus }>;
  prepareMerge(dispatch: DispatchRecord): Promise<{
    detail: string;
    preparation?: Omit<MergePreparation, "checkedAt">;
    status: MergeStatus;
  }>;
  hasReviewableChanges(
    dispatch: Pick<DispatchRecord, "worktreeId">,
  ): Promise<boolean>;
  hasUnresolvedConflicts(
    dispatch: Pick<DispatchRecord, "worktreeId">,
  ): Promise<boolean>;
  stageResolvedConflicts(
    dispatch: Pick<DispatchRecord, "worktreeId">,
    preparation: MergePreparation,
  ): Promise<void>;
  discardGeneratedArtifacts(dispatch: DispatchRecord): Promise<string[]>;
  beginConflictResolution(
    dispatch: DispatchRecord,
    preparation: MergePreparation,
  ): Promise<void>;
  restoreConflictResolution(dispatch: DispatchRecord, packageHead: string): Promise<void>;
  finalize(
    dispatch: DispatchRecord,
    commitMessage: string,
    expectedFingerprint: string,
  ): Promise<{
    acceptedWorktreeFingerprint?: string;
    detail: string;
    preparation?: Omit<MergePreparation, "checkedAt">;
    status: MergeStatus;
  }>;
  reviewFingerprint(dispatch: DispatchRecord): Promise<string>;
  merge(dispatch: DispatchRecord, preparation?: MergePreparation): Promise<string>;
}
