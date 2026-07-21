import type { RPCSchema } from "electrobun";

export type CheckStatus = "idle" | "running" | "pass" | "warn" | "fail";

export interface ValidationCheck {
  status: CheckStatus;
  title: string;
  detail: string;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface ValidationSnapshot {
  overall: CheckStatus;
  checkedAt: string | null;
  runtime: {
    platform: string;
    architecture: string;
    bunVersion: string;
  };
  database: ValidationCheck;
  project: ValidationCheck;
  codexCli: ValidationCheck;
  appServer: ValidationCheck;
}

export type ConfirmationRequest =
  | {
      action: "dispatch-package";
      subject: string;
      repositoryHead: string;
    }
  | {
      action: "cancel-dispatch";
      subject: string;
    }
  | {
      action: "merge-dispatch";
      subject: string;
    }
  | {
      action: "accept-review";
      subject: string;
      unresolvedGaps: boolean;
    }
  | {
      action: "accept-and-merge";
      subject: string;
      unresolvedGaps: boolean;
    };

export type TaskStatus = "inbox" | "done";

export interface TaskItem {
  id: string;
  repositoryId: string;
  content: string;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
}

export type ConsultationStatus =
  | "starting"
  | "running"
  | "completed"
  | "failed"
  | "interrupted";

export interface ConsultationEvidence {
  path: string;
  detail: string;
}

export interface ConsultationOption {
  title: string;
  description: string;
  tradeoffs: string;
}

export interface ConsultationProposedTask {
  title: string;
  details: string;
}

export interface ConsultationResponse {
  answer: string;
  evidence: ConsultationEvidence[];
  options: ConsultationOption[];
  recommendation: string;
  openQuestions: string[];
  proposedTasks: ConsultationProposedTask[];
}

export interface ConsultationTurn {
  id: string;
  question: string;
  status: ConsultationStatus;
  response: ConsultationResponse | null;
  codexTurnId: string | null;
  model: string | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

export type ConsultationScope =
  | { kind: "project" }
  | {
      kind: "package";
      dispatchId: string;
      packageTitle: string;
    };

export interface ConsultationRecord {
  schemaVersion: 1;
  id: string;
  repositoryId: string;
  worktreeId: string;
  worktreePath: string;
  repositoryHead: string;
  repositoryDirty: boolean;
  contextFingerprint: string;
  scope: ConsultationScope;
  title: string;
  threadId: string | null;
  model: string | null;
  status: ConsultationStatus;
  turns: ConsultationTurn[];
  createdAt: string;
  updatedAt: string;
}

export interface WorktreeContext {
  repositoryId: string;
  worktreeId: string;
  root: string;
  name: string;
  branch: string;
  head: string;
  dirty: boolean;
}

export interface DiscoveredProject {
  path: string;
  name: string;
  originUrl: string | null;
  lastUsedAt: string;
}

export interface ExecutionModelOption {
  id: string;
  model: string;
  displayName: string;
  description: string;
  isDefault: boolean;
  supportedReasoningEfforts: ExecutionReasoningEffortOption[];
  defaultReasoningEffort: string;
}

export interface ExecutionReasoningEffortOption {
  reasoningEffort: string;
  description: string;
}

export interface RepositoryRecord {
  id: string;
  name: string;
  commonDirectory: string;
  originUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export type WorktreeState = "available" | "locked" | "prunable" | "missing";

export interface WorktreeRecord {
  id: string;
  repositoryId: string;
  root: string;
  gitDirectory: string;
  branch: string;
  head: string;
  dirty: boolean;
  state: WorktreeState;
  isMain: boolean;
  lastSeenAt: string;
}

export interface ProjectRecord {
  repository: RepositoryRecord;
  worktrees: WorktreeRecord[];
}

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

export type DispatchStatus =
  | "starting"
  | "running"
  | "cancelling"
  | "cancelled"
  | "completed"
  | "blocked"
  | "failed"
  | "interrupted";

export type MergeStatus = "unavailable" | "ready" | "blocked" | "merged";

export interface MergeConflictFile {
  path: string;
  kind: string;
  baseDiff: string;
  packageDiff: string;
  conflictDiff: string;
}

export interface MergePreparation {
  baseHead: string;
  packageHead: string;
  mergeBase: string;
  checkedAt: string;
  conflicts: MergeConflictFile[];
  truncated: boolean;
}
export type AgentOutcome = "succeeded" | "blocked" | "failed";
export type DispatchProblemStage =
  | "startup"
  | "execution"
  | "validation"
  | "review"
  | "merge"
  | "recovery";
export type DispatchProblemSource =
  | "user"
  | "git"
  | "codex"
  | "environment"
  | "backlogsmith";
export type DispatchProblemCertainty = "confirmed" | "uncertain";
export type DispatchTaskImplementation =
  | "completed"
  | "partial"
  | "not_started"
  | "unknown";
export type DispatchTaskVerification =
  | "passed"
  | "failed"
  | "not_run"
  | "manual_required";

export interface DispatchProblem {
  stage: DispatchProblemStage;
  code: string;
  source: DispatchProblemSource;
  certainty: DispatchProblemCertainty;
  message: string;
  technicalDetail: string | null;
  occurredAt: string;
}

export interface DispatchTaskResult {
  planItemIndex: number;
  implementation: DispatchTaskImplementation;
  verification: DispatchTaskVerification;
  evidence: string[];
  gaps: string[];
}
export type ReviewCriterionVerdict =
  | "passed"
  | "partial"
  | "failed"
  | "not_verified";
export type ReviewGapKind = "implementation" | "verification";
export type ReviewRecommendation =
  | "approve"
  | "changes_required"
  | "manual_review";
export type DispatchReviewStatus =
  | "running"
  | "completed"
  | "failed"
  | "accepted";

export interface DispatchItem {
  planItemIndex: number;
  title: string;
  prompt: string;
  acceptanceCriteria: string[];
}

export interface DispatchTransition {
  status: DispatchStatus;
  at: string;
  initiator: "user" | "agent" | "codex" | "backlogsmith" | "recovery";
  detail: string | null;
}

export interface DispatchReviewCriterion {
  criterionId: string;
  source: "package" | "revision";
  planItemIndex: number;
  planItemTitle: string;
  criterion: string;
  verdict: ReviewCriterionVerdict;
  evidence: string[];
  gap: string | null;
  gapKind: ReviewGapKind | null;
  manualVerification: {
    evidence: string;
    verifiedAt: string;
    verdict: "passed" | "failed";
  } | null;
}

export function effectiveReviewCriterionVerdict(
  criterion: Pick<DispatchReviewCriterion, "manualVerification" | "verdict">,
): ReviewCriterionVerdict {
  return criterion.manualVerification?.verdict ?? criterion.verdict;
}

export function deriveReviewRecommendation(
  criteria: DispatchReviewCriterion[],
  risks: string[],
): ReviewRecommendation {
  if (
    criteria.some((criterion) => {
      const verdict = effectiveReviewCriterionVerdict(criterion);
      return verdict === "failed" || verdict === "partial";
    })
  ) {
    return "changes_required";
  }
  if (
    risks.length > 0 ||
    criteria.some((criterion) =>
      effectiveReviewCriterionVerdict(criterion) === "not_verified" ||
      (criterion.manualVerification === null && criterion.evidence.length === 0)
    )
  ) {
    return "manual_review";
  }
  return "approve";
}

export interface DispatchReview {
  status: DispatchReviewStatus;
  requestedAt: string;
  completedAt: string | null;
  acceptedAt: string | null;
  threadId: string | null;
  model: string | null;
  summary: string | null;
  recommendation: ReviewRecommendation | null;
  criteria: DispatchReviewCriterion[];
  changedFiles: string[];
  validation: string[];
  gaps: string[];
  risks: string[];
  worktreeFingerprint: string | null;
  acceptedWorktreeFingerprint: string | null;
  error: string | null;
}

export interface DispatchFeedback {
  id: string;
  content: string;
  requestedAt: string;
}

export type DispatchRevisionContext =
  | { kind: "implementation" }
  | { kind: "user-change" }
  | {
      kind: "conflict-resolution";
      preparation: MergePreparation;
    };

export interface DispatchRevision {
  number: number;
  repositoryHead: string;
  context: DispatchRevisionContext;
  mergePreparation: MergePreparation | null;
  feedback: DispatchFeedback[];
  startedAt: string;
  completedAt: string;
  threadId: string | null;
  turnId: string | null;
  model: string | null;
  reasoningEffort: string | null;
  status: DispatchStatus;
  agentOutcome: AgentOutcome | null;
  taskResults: DispatchTaskResult[];
  problem: DispatchProblem | null;
  finalResponse: string | null;
  validation: string[];
  risks: string[];
  review: DispatchReview | null;
  error: string | null;
}

export type DispatchActivityKind =
  | "analysis"
  | "command"
  | "file-change"
  | "plan"
  | "tool";

export type DispatchActivityStatus = "running" | "completed" | "failed";

export interface DispatchActivityEvent {
  id: string;
  revisionNumber: number;
  kind: DispatchActivityKind;
  status: DispatchActivityStatus;
  title: string;
  detail: string | null;
  startedAt: string;
  completedAt: string | null;
}

export function settleDispatchActivity(
  activity: DispatchActivityEvent[],
  revisionNumber: number,
  status: Exclude<DispatchActivityStatus, "running">,
  completedAt: string,
): DispatchActivityEvent[] {
  return activity.map((event) =>
    event.revisionNumber === revisionNumber && event.status === "running"
      ? { ...event, status, completedAt }
      : event
  );
}

export interface DispatchRecord {
  schemaVersion: 6;
  id: string;
  providerId: string;
  repositoryId: string;
  baseWorktreeId: string;
  worktreeId: string;
  worktreePath: string;
  branch: string;
  planId: string;
  planTitle: string;
  packageId: string;
  packageLogicalId: string;
  packageTitle: string;
  repositoryHead: string;
  items: DispatchItem[];
  revisionNumber: number;
  revisionStartedAt: string;
  revisionContext: DispatchRevisionContext;
  revisionFeedback: DispatchFeedback[];
  pendingFeedback: DispatchFeedback[];
  revisions: DispatchRevision[];
  activity: DispatchActivityEvent[];
  threadId: string | null;
  threadPresentationRevision: number | null;
  turnId: string | null;
  model: string | null;
  reasoningEffort: string | null;
  status: DispatchStatus;
  agentOutcome: AgentOutcome | null;
  taskResults: DispatchTaskResult[];
  problem: DispatchProblem | null;
  finalResponse: string | null;
  validation: string[];
  risks: string[];
  reviewRequired: boolean;
  review: DispatchReview | null;
  error: string | null;
  mergeStatus: MergeStatus;
  mergeDetail: string;
  mergePreparation: MergePreparation | null;
  mergedAt: string | null;
  mergeCommit: string | null;
  transitions: DispatchTransition[];
  createdAt: string;
  updatedAt: string;
}

export type DispatchRecoveryKind =
  | "none"
  | "track"
  | "reconnect"
  | "retry_dispatch"
  | "continue_package"
  | "retry_review"
  | "request_changes"
  | "verify_manually"
  | "accept_merge"
  | "retry_merge"
  | "resolve_conflicts";

export interface DispatchRecovery {
  kind: DispatchRecoveryKind;
  label: string;
}

export function deriveDispatchRecovery(
  dispatch: Pick<
    DispatchRecord,
    | "agentOutcome"
    | "mergePreparation"
    | "mergeStatus"
    | "mergedAt"
    | "pendingFeedback"
    | "problem"
    | "review"
    | "status"
    | "threadId"
    | "turnId"
  >,
): DispatchRecovery {
  if (dispatch.mergedAt !== null) {
    return { kind: "none", label: "Merged" };
  }
  if (
    dispatch.status === "starting" ||
    dispatch.status === "running" ||
    dispatch.status === "cancelling"
  ) {
    return dispatch.problem?.certainty === "uncertain"
      ? { kind: "reconnect", label: "Check status" }
      : { kind: "track", label: "View activity" };
  }
  if (dispatch.review?.status === "running") {
    return { kind: "track", label: "View review" };
  }
  if (dispatch.review?.status === "accepted") {
    if (dispatch.mergePreparation?.conflicts.length) {
      return { kind: "resolve_conflicts", label: "Resolve conflicts" };
    }
    return dispatch.mergeStatus === "ready"
      ? { kind: "retry_merge", label: "Merge" }
      : dispatch.mergeStatus === "blocked"
        ? { kind: "retry_merge", label: "Retry merge" }
        : { kind: "none", label: "Accepted" };
  }
  if (dispatch.review?.status === "failed") {
    return { kind: "retry_review", label: "Retry review" };
  }
  if (dispatch.review?.status === "completed") {
    if (dispatch.review.recommendation === "changes_required") {
      return { kind: "request_changes", label: "Request changes" };
    }
    if (dispatch.review.recommendation === "manual_review") {
      return { kind: "verify_manually", label: "Verify manually" };
    }
    return { kind: "accept_merge", label: "Accept & merge" };
  }
  if (
    dispatch.status === "failed" ||
    dispatch.status === "blocked" ||
    dispatch.status === "cancelled" ||
    dispatch.status === "interrupted"
  ) {
    if (dispatch.status === "interrupted" && dispatch.turnId === null) {
      return { kind: "reconnect", label: "Check status" };
    }
    if (dispatch.threadId !== null && dispatch.turnId !== null) {
      return { kind: "continue_package", label: "Continue package" };
    }
    if (dispatch.problem?.certainty === "uncertain") {
      return { kind: "reconnect", label: "Check status" };
    }
    return dispatch.mergeStatus === "blocked"
      ? { kind: "none", label: "Inspect worktree" }
      : { kind: "retry_dispatch", label: "Retry dispatch" };
  }
  if (dispatch.status === "completed" && dispatch.agentOutcome === "succeeded") {
    return { kind: "retry_review", label: "Run review" };
  }
  if (
    dispatch.status === "completed" &&
    dispatch.review === null &&
    dispatch.mergeStatus === "blocked"
  ) {
    return { kind: "retry_dispatch", label: "Retry dispatch" };
  }
  return { kind: "none", label: "No action available" };
}

export function isDispatchRetryable(
  dispatch: Pick<
    DispatchRecord,
    "status" | "mergeStatus" | "mergedAt" | "pendingFeedback" | "review"
  > & Partial<
    Pick<DispatchRecord, "revisionNumber" | "threadId" | "turnId">
  >,
): boolean {
  return deriveDispatchRecovery({
    ...dispatch,
    agentOutcome: null,
    mergePreparation: null,
    problem: null,
    threadId: dispatch.threadId ?? null,
    turnId: dispatch.turnId ?? null,
  }).kind === "retry_dispatch";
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

export type BacklogSmithRPC = {
  bun: RPCSchema<{
    requests: {
      getValidationStatus: {
        params: Record<string, never>;
        response: ValidationSnapshot;
      };
      runValidation: {
        params: { projectPath?: string };
        response: ValidationSnapshot;
      };
      stopAppServer: {
        params: Record<string, never>;
        response: ValidationSnapshot;
      };
      getApplicationState: {
        params: Record<string, never>;
        response: ApplicationSnapshot;
      };
      refreshProjects: {
        params: Record<string, never>;
        response: ApplicationSnapshot;
      };
      chooseProjectDirectory: {
        params: Record<string, never>;
        response: { path: string | null };
      };
      confirmAction: {
        params: ConfirmationRequest;
        response: { confirmed: boolean };
      };
      openProject: {
        params: { path: string };
        response: ApplicationSnapshot;
      };
      selectWorktree: {
        params: { worktreeId: string };
        response: ApplicationSnapshot;
      };
      createTask: {
        params: { content: string };
        response: ApplicationSnapshot;
      };
      replan: {
        params: Record<string, never>;
        response: ApplicationSnapshot;
      };
      updatePlanItem: {
        params: {
          planId: string;
          packageLogicalId: string;
          planItemId: string;
          prompt: string;
          acceptanceCriteria: string[];
        };
        response: ApplicationSnapshot;
      };
      listExecutionModels: {
        params: Record<string, never>;
        response: ExecutionModelOption[];
      };
      startDispatch: {
        params: {
          planId: string;
          packageId: string;
          model: string;
          reasoningEffort: string;
        };
        response: ApplicationSnapshot;
      };
      cancelDispatch: {
        params: { dispatchId: string };
        response: ApplicationSnapshot;
      };
      reviewDispatch: {
        params: { dispatchId: string };
        response: ApplicationSnapshot;
      };
      acceptDispatchReview: {
        params: { dispatchId: string };
        response: ApplicationSnapshot;
      };
      acceptAndMergeDispatch: {
        params: { dispatchId: string };
        response: ApplicationSnapshot;
      };
      resolveDispatchConflicts: {
        params: { dispatchId: string };
        response: ApplicationSnapshot;
      };
      requestDispatchChanges: {
        params: { dispatchId: string; content: string };
        response: ApplicationSnapshot;
      };
      continueDispatch: {
        params: { dispatchId: string };
        response: ApplicationSnapshot;
      };
      setDispatchCriterionVerification: {
        params: {
          criterionId: string;
          dispatchId: string;
          evidence: string;
          verdict: "passed" | "failed" | null;
        };
        response: ApplicationSnapshot;
      };
      startConsultation: {
        params: { question: string; dispatchId?: string };
        response: ApplicationSnapshot;
      };
      continueConsultation: {
        params: { consultationId: string; question: string };
        response: ApplicationSnapshot;
      };
      cancelConsultation: {
        params: { consultationId: string };
        response: ApplicationSnapshot;
      };
      mergeDispatch: {
        params: { dispatchId: string };
        response: ApplicationSnapshot;
      };
      openCodexTask: {
        params: { dispatchId: string };
        response: { opened: boolean };
      };
      openDispatchWorktree: {
        params: { dispatchId: string };
        response: { opened: boolean };
      };
    };
    messages: Record<string, never>;
  }>;
  webview: RPCSchema<{
    requests: Record<string, never>;
    messages: {
      validationUpdated: ValidationSnapshot;
      applicationUpdated: ApplicationSnapshot;
    };
  }>;
};
