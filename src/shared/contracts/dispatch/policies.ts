import type {
  DispatchActivityEvent,
  DispatchActivityStatus,
  DispatchRecord,
  DispatchRecovery,
  DispatchReviewCriterion,
  ReviewCriterionVerdict,
  ReviewRecommendation,
} from "./model";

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
