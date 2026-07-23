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
