import {
  AlertCircleIcon,
  ArrowLeft01Icon,
  BubbleChatIcon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  CircleDotIcon,
  CodeIcon,
  GitMergeIcon,
  RefreshIcon,
  SearchList01Icon,
  TerminalIcon,
} from "@hugeicons/core-free-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { deriveDispatchRecovery, effectiveReviewCriterionVerdict } from "../../../shared/contracts";
import type {
  DispatchRecord,
  DispatchReviewCriterion,
  ReviewCriterionVerdict,
  ReviewRecommendation,
} from "../../../shared/contracts";
import { AppIcon } from "../../shared/ui";
import {
  getDispatchTaskProgress,
  isDispatchRevisionRetryable,
} from "./package-view-model";

const verdictLabels: Record<ReviewCriterionVerdict, string> = {
  passed: "Passed",
  partial: "Partial",
  failed: "Failed",
  not_verified: "Not verified",
};

const recommendationLabels: Record<ReviewRecommendation, string> = {
  approve: "Ready for acceptance",
  changes_required: "Changes required",
  manual_review: "Manual review required",
};

interface DispatchReviewViewProps {
  busyAction: string | null;
  dispatch: DispatchRecord;
  onAccept: (dispatch: DispatchRecord) => Promise<void>;
  onBack: () => void;
  onContinue: (dispatch: DispatchRecord) => Promise<void>;
  onDiscuss: (dispatch: DispatchRecord) => void;
  onMerge: (dispatch: DispatchRecord) => Promise<void>;
  onOpenThread: (dispatch: DispatchRecord) => Promise<void>;
  onOpenWorktree: (dispatch: DispatchRecord) => Promise<void>;
  onReviewAgain: (dispatch: DispatchRecord) => Promise<void>;
  onResolveConflicts: (dispatch: DispatchRecord) => Promise<void>;
  onRetryRevision: (dispatch: DispatchRecord) => Promise<void>;
  onSetCriterionVerification: (
    dispatch: DispatchRecord,
    criterionId: string,
    verdict: "passed" | "failed" | null,
    evidence: string,
  ) => Promise<boolean>;
}

type ReviewTaskStatus = "changes_required" | "manual_review" | "passed";

function reviewTaskStatus(criteria: DispatchReviewCriterion[]): ReviewTaskStatus {
  if (criteria.some((criterion) => {
    const verdict = effectiveReviewCriterionVerdict(criterion);
    return verdict === "failed" || verdict === "partial";
  })) {
    return "changes_required";
  }
  if (criteria.some((criterion) =>
    effectiveReviewCriterionVerdict(criterion) === "not_verified"
  )) {
    return "manual_review";
  }
  return "passed";
}

const taskStatusLabels: Record<ReviewTaskStatus, string> = {
  changes_required: "Changes required",
  manual_review: "Manual check required",
  passed: "Verified",
};

function ReviewList({
  empty,
  items,
}: {
  empty: string;
  items: string[];
}) {
  return items.length > 0
    ? <ul>{items.map((item, index) => <li key={`${index}:${item}`}>{item}</li>)}</ul>
    : <p>{empty}</p>;
}

function CriterionEvidence({
  evidence,
  gap,
  gapKind,
  resolved,
}: {
  evidence: string[];
  gap: string | null;
  gapKind: DispatchReviewCriterion["gapKind"];
  resolved: boolean;
}) {
  return (
    <>
      <div className="bs-review-criterion__evidence">
        <strong>Evidence</strong>
        <ReviewList
          empty="No direct evidence was available."
          items={evidence}
        />
      </div>
      {gap ? (
        <div
          className="bs-review-criterion__gap"
          data-gap-kind={gapKind}
          data-resolved={resolved}
        >
          <strong>
            {resolved
              ? "Original reviewer note"
              : gapKind === "verification"
                ? "Verification needed"
                : "Implementation gap"}
          </strong>
          <p>{gap}</p>
        </div>
      ) : null}
    </>
  );
}

function CriterionCard({
  busy,
  criterion,
  dispatch,
  editable,
  index,
  onSetVerification,
}: {
  busy: boolean;
  criterion: DispatchReviewCriterion;
  dispatch: DispatchRecord;
  editable: boolean;
  index: number;
  onSetVerification: DispatchReviewViewProps["onSetCriterionVerification"];
}) {
  const [manualEvidence, setManualEvidence] = useState(
    criterion.manualVerification?.evidence ?? "",
  );
  const [feedback, setFeedback] = useState<string | null>(null);
  const effectiveVerdict = effectiveReviewCriterionVerdict(criterion);
  const canVerifyManually = criterion.gapKind === "verification";

  useEffect(() => {
    setManualEvidence(criterion.manualVerification?.evidence ?? "");
    setFeedback(null);
  }, [criterion.manualVerification]);

  async function saveManualVerification(verdict: "passed" | "failed") {
    const evidence = manualEvidence.trim();
    if (!evidence) {
      setFeedback("Describe what you checked and observed.");
      return;
    }
    setFeedback(null);
    setFeedback(
      await onSetVerification(dispatch, criterion.criterionId, verdict, evidence)
        ? "Manual verification saved."
        : "Manual verification could not be saved.",
    );
  }

  async function clearManualVerification() {
    setFeedback(null);
    if (await onSetVerification(dispatch, criterion.criterionId, null, "")) {
      setManualEvidence("");
      setFeedback("Manual verification cleared.");
    } else {
      setFeedback("Manual verification could not be cleared.");
    }
  }

  return (
    <article className="bs-review-criterion" data-verdict={effectiveVerdict}>
      <div className="bs-review-criterion__marker" aria-hidden="true">
        <AppIcon
          icon={effectiveVerdict === "passed" ? CheckmarkCircle02Icon : CircleDotIcon}
          size={15}
        />
      </div>
      <div className="bs-review-criterion__body">
        <div className="bs-review-criterion__heading">
          <div>
            <span>Criterion {index + 1}</span>
            <strong>{criterion.criterion}</strong>
          </div>
          <span>
            {criterion.manualVerification ? "Manual · " : ""}
            {verdictLabels[effectiveVerdict]}
          </span>
        </div>
        {criterion.verdict === "passed" && !criterion.manualVerification ? (
          <details className="bs-review-criterion__details">
            <summary>Evidence</summary>
            <CriterionEvidence
              evidence={criterion.evidence}
              gap={criterion.gap}
              gapKind={criterion.gapKind}
              resolved={criterion.manualVerification !== null}
            />
          </details>
        ) : (
          <div className="bs-review-criterion__attention">
            <CriterionEvidence
              evidence={criterion.evidence}
              gap={criterion.gap}
              gapKind={criterion.gapKind}
              resolved={criterion.manualVerification !== null}
            />
          </div>
        )}
        {criterion.manualVerification ? (
          <div
            className="bs-review-criterion__manual-result"
            data-verdict={criterion.manualVerification.verdict}
          >
            <strong>Manual verification</strong>
            <p>{criterion.manualVerification.evidence}</p>
            <time dateTime={criterion.manualVerification.verifiedAt}>
              {new Date(criterion.manualVerification.verifiedAt).toLocaleString()}
            </time>
          </div>
        ) : null}
        {canVerifyManually && editable ? (
          <details className="bs-review-criterion__manual">
            <summary>
              {criterion.manualVerification
                ? "Update manual verification"
                : "Record manual verification"}
            </summary>
            <div>
              <label htmlFor={`manual-verification-${criterion.criterionId}`}>
                What did you check?
              </label>
              <textarea
                id={`manual-verification-${criterion.criterionId}`}
                value={manualEvidence}
                disabled={busy}
                maxLength={2_000}
                rows={3}
                placeholder="Describe the runtime, visual, or interaction check and what you observed…"
                onChange={(event) => {
                  setManualEvidence(event.target.value);
                  setFeedback(null);
                }}
              />
              <div className="bs-review-criterion__manual-actions">
                {criterion.manualVerification ? (
                  <button
                    className="bs-button bs-button--ghost"
                    type="button"
                    disabled={busy}
                    onClick={() => void clearManualVerification()}
                  >
                    <AppIcon icon={CancelCircleIcon} />
                    Clear
                  </button>
                ) : null}
                <button
                  className="bs-button bs-button--secondary"
                  type="button"
                  disabled={busy || !manualEvidence.trim()}
                  onClick={() => void saveManualVerification("failed")}
                >
                  <AppIcon icon={AlertCircleIcon} />
                  Mark failed
                </button>
                <button
                  className="bs-button bs-button--primary"
                  type="button"
                  disabled={busy || !manualEvidence.trim()}
                  onClick={() => void saveManualVerification("passed")}
                >
                  <AppIcon icon={CheckmarkCircle02Icon} />
                  Confirm passed
                </button>
              </div>
              {feedback ? <p role="status">{feedback}</p> : null}
            </div>
          </details>
        ) : null}
      </div>
    </article>
  );
}

export function DispatchReviewView({
  busyAction,
  dispatch,
  onAccept,
  onBack,
  onContinue,
  onDiscuss,
  onMerge,
  onOpenThread,
  onOpenWorktree,
  onReviewAgain,
  onResolveConflicts,
  onRetryRevision,
  onSetCriterionVerification,
}: DispatchReviewViewProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const review = dispatch.review;
  const counts = useMemo(() => {
    const initial = {
      failed: 0,
      not_verified: 0,
      partial: 0,
      passed: 0,
      total: review?.criteria.length ?? 0,
    };
    for (const criterion of review?.criteria ?? []) {
      initial[effectiveReviewCriterionVerdict(criterion)] += 1;
    }
    return initial;
  }, [review?.criteria]);
  const taskGroups = useMemo(() => dispatch.items.map((item) => {
    const criteria = review?.criteria.filter((criterion) =>
      criterion.source === "package" &&
      criterion.planItemIndex === item.planItemIndex
    ) ?? [];
    return {
      criteria,
      item,
      status: reviewTaskStatus(criteria),
    };
  }), [dispatch.items, review?.criteria]);
  const revisionCriteria = useMemo(
    () => review?.criteria.filter((criterion) => criterion.source === "revision") ?? [],
    [review?.criteria],
  );
  const verifiedTaskCount = taskGroups.filter((group) =>
    group.criteria.length > 0 && group.status === "passed"
  ).length;
  const isBusy = busyAction !== null;
  const reviewBusy = busyAction === `review:${dispatch.id}` ||
    review?.status === "running";
  const acceptBusy = busyAction === `accept-and-merge:${dispatch.id}`;
  const mergeBusy = busyAction === `merge:${dispatch.id}`;
  const conflictPreparation = dispatch.mergePreparation?.conflicts.length
    ? dispatch.mergePreparation
    : null;
  const openThreadBusy = busyAction === `open-codex:${dispatch.id}`;
  const continueBusy = busyAction === `continue-dispatch:${dispatch.id}`;
  const resolveConflictsBusy = busyAction === `resolve-conflicts:${dispatch.id}`;
  const retryRevisionBusy = busyAction === `request-changes:${dispatch.id}`;
  const revisionRetryable = isDispatchRevisionRetryable(dispatch);
  const recovery = deriveDispatchRecovery(dispatch);
  const continueable = recovery.kind === "continue_package" && !revisionRetryable;
  const mergeRetryable = recovery.kind === "retry_merge";
  const taskProgress = useMemo(() => getDispatchTaskProgress(dispatch), [dispatch]);
  const reviewEditable = review?.status === "completed" &&
    dispatch.pendingFeedback.length === 0 &&
    dispatch.mergeCommit === null &&
    dispatch.mergedAt === null;
  const revisionActive = dispatch.status === "starting" || dispatch.status === "running";
  const implementationActive = revisionActive || dispatch.status === "cancelling";
  const implementationStatusLabel = dispatch.status === "starting"
    ? "Starting implementation"
    : dispatch.status === "cancelling"
      ? "Cancelling implementation"
      : "Implementation in progress";
  const canRunReview = dispatch.status === "completed" &&
    dispatch.agentOutcome === "succeeded" &&
    dispatch.pendingFeedback.length === 0 &&
    dispatch.mergedAt === null;
  const reviewDetail = review?.status === "completed" && review.recommendation
    ? review.recommendation === "approve"
      ? "All acceptance criteria are verified; user acceptance is required"
      : review.recommendation === "manual_review"
        ? "Implementation review is complete; manual verification is still required"
        : "Independent review found implementation gaps"
    : dispatch.mergeDetail;

  useEffect(() => {
    headingRef.current?.focus();
  }, [dispatch.id]);

  return (
    <section className="bs-review" aria-labelledby="review-heading">
      <div className="bs-review__toolbar">
        <button
          className="bs-review__back"
          type="button"
          onClick={onBack}
        >
          <AppIcon icon={ArrowLeft01Icon} />
          Plan
        </button>
        <div className="bs-review__actions">
          <button
            className="bs-button bs-button--ghost"
            type="button"
            title="Open this package worktree in the system default terminal"
            disabled={isBusy}
            onClick={() => void onOpenWorktree(dispatch)}
          >
            <AppIcon icon={TerminalIcon} />
            Open in Terminal
          </button>
          {dispatch.threadId &&
              dispatch.status !== "starting" &&
              dispatch.status !== "running" &&
              dispatch.status !== "cancelling" ? (
            <button
              className="bs-button bs-button--ghost"
              type="button"
              aria-label="Discuss this package with Codex (code read-only)"
              title="Discuss this package with Codex without changing files"
              disabled={isBusy}
              onClick={() => onDiscuss(dispatch)}
            >
              <AppIcon icon={BubbleChatIcon} />
              Discuss
            </button>
          ) : null}
          {dispatch.threadId &&
              !implementationActive &&
              review?.status !== "accepted" &&
              dispatch.mergedAt === null ? (
            <button
              className="bs-button bs-button--ghost"
              type="button"
              title="Open this package’s existing Codex conversation"
              disabled={isBusy}
              onClick={() => void onOpenThread(dispatch)}
            >
              <AppIcon icon={CodeIcon} />
              {openThreadBusy ? "Preparing…" : "Open in Codex"}
            </button>
          ) : null}
          {review?.status !== "accepted" && canRunReview ? (
            <button
              className="bs-button bs-button--secondary"
              type="button"
              disabled={isBusy || reviewBusy}
              onClick={() => void onReviewAgain(dispatch)}
            >
              <AppIcon icon={SearchList01Icon} />
              {reviewBusy ? "Reviewing…" : review ? "Review again" : "Run review"}
            </button>
          ) : null}
          {revisionRetryable ? (
            <button
              className="bs-button bs-button--secondary"
              type="button"
              disabled={isBusy}
              onClick={() => void onRetryRevision(dispatch)}
            >
              <AppIcon icon={RefreshIcon} />
              {retryRevisionBusy ? "Retrying revision…" : "Retry revision"}
            </button>
          ) : null}
          {continueable ? (
            <button
              className="bs-button bs-button--secondary"
              type="button"
              disabled={isBusy}
              onClick={() => void onContinue(dispatch)}
            >
              <AppIcon icon={RefreshIcon} />
              {continueBusy ? "Continuing…" : "Continue package"}
            </button>
          ) : null}
          {review?.status === "completed" && dispatch.pendingFeedback.length === 0 ? (
            <button
              className="bs-button bs-button--primary"
              type="button"
              disabled={isBusy}
              onClick={() => void onAccept(dispatch)}
            >
              <AppIcon icon={GitMergeIcon} />
              {acceptBusy ? "Checking & merging…" : "Accept & merge"}
            </button>
          ) : null}
          {review?.status === "accepted" && mergeRetryable ? (
            <button
              className="bs-button bs-button--primary"
              type="button"
              disabled={isBusy}
              onClick={() => void onMerge(dispatch)}
            >
              <AppIcon icon={GitMergeIcon} />
              {mergeBusy ? "Rechecking & merging…" : "Retry merge"}
            </button>
          ) : null}
        </div>
      </div>

      <header className="bs-review__header">
        <div className="bs-review__heading">
          <span className="bs-section-label">Acceptance review</span>
          <h1 id="review-heading" ref={headingRef} tabIndex={-1}>
            {dispatch.packageTitle}
          </h1>
          <p>Revision {dispatch.revisionNumber} · {reviewDetail}</p>
        </div>
      </header>

      <div
        className="bs-review__status"
        data-recommendation={review?.recommendation ?? "pending"}
        data-status={review?.status ?? "pending"}
      >
        <div className="bs-review__status-primary">
          <span>{!review && implementationActive ? "Run status" : "Review status"}</span>
          <strong>
            {!review && (implementationActive ? implementationStatusLabel : "Not started")}
            {review?.status === "running" && "Independent review in progress"}
            {review?.status === "failed" && "Review failed"}
            {review?.status === "completed" && review.recommendation &&
              recommendationLabels[review.recommendation]}
            {review?.status === "accepted" && (
              conflictPreparation ? "Merge blocked by conflicts" : "Accepted by user"
            )}
          </strong>
          <progress
            aria-label={`${counts.passed} of ${counts.total} criteria passed`}
            max={Math.max(counts.total, 1)}
            value={counts.passed}
          />
        </div>
        <div>
          <span>{review ? "Tasks verified" : "Tasks complete"}</span>
          <strong>
            {review ? verifiedTaskCount : taskProgress.completed} / {dispatch.items.length}
          </strong>
        </div>
        <div>
          <span>Criteria verified</span>
          <strong>{counts.passed} / {counts.total}</strong>
        </div>
        <div>
          <span>Manual checks left</span>
          <strong>{counts.not_verified}</strong>
        </div>
      </div>

      {review && review.criteria.length > 0 ? (
        <p className="bs-review__count-explanation">
          This package contains {dispatch.items.length} task
          {dispatch.items.length === 1 ? "" : "s"} and {review.criteria.length} acceptance
          {" "}criteria. Criteria measure verification coverage, not additional implementation tasks.
        </p>
      ) : null}

      {review?.error ? (
        <div className="bs-review__notice" data-status="failed" role="alert">
          <strong>The report could not be completed</strong>
          <p>{review.error}</p>
        </div>
      ) : null}
      {dispatch.problem ? (
        <section className="bs-dispatch-problem" role="alert">
          <header>
            <span>{dispatch.problem.stage} issue</span>
            <strong>{dispatch.problem.message}</strong>
          </header>
          <div>
            <span>{taskProgress.completed} of {taskProgress.total} tasks complete</span>
            {taskProgress.partial > 0 ? <span>{taskProgress.partial} partial</span> : null}
            {taskProgress.unknown > 0 ? <span>{taskProgress.unknown} not reported</span> : null}
          </div>
          <p>
            Existing changes remain in <strong>{dispatch.branch}</strong>. {dispatch.problem.stage ===
                "merge"
              ? "Use the merge recovery action above after resolving the reported Git state."
              : dispatch.problem.stage === "review"
                ? "Retry the independent review without rerunning implementation."
                : "Continue in this package instead of starting a duplicate writer."}
          </p>
          {dispatch.problem.technicalDetail ? (
            <details>
              <summary>Technical details</summary>
              <pre><code>{dispatch.problem.technicalDetail}</code></pre>
            </details>
          ) : null}
        </section>
      ) : null}
      {review?.status === "running" ? (
        <div className="bs-review__notice" data-status="running" aria-live="polite">
          <strong>Inspecting the worktree independently</strong>
          <p>The reviewer is comparing the implementation with every acceptance criterion.</p>
        </div>
      ) : null}
      {dispatch.pendingFeedback.length > 0 ? (
        <div className="bs-review__notice" data-status="pending" aria-live="polite">
          <strong>
            {dispatch.pendingFeedback.length} change request
            {dispatch.pendingFeedback.length === 1 ? "" : "s"} queued
          </strong>
          <p>
            {revisionActive || review?.status === "running"
              ? "BacklogSmith will start the next revision when the active stage finishes."
              : "The queued feedback is ready to apply in this package worktree."}
          </p>
        </div>
      ) : null}
      {dispatch.taskResults.length > 0 && (!review || dispatch.problem) ? (
        <section
          className="bs-implementation-results"
          aria-labelledby="implementation-results-heading"
        >
          <header>
            <div>
              <span className="bs-section-label">Execution report</span>
              <h2 id="implementation-results-heading">Implementation progress</h2>
            </div>
            <span>{taskProgress.completed} / {taskProgress.total} complete</span>
          </header>
          <ol>
            {dispatch.items.map((item, index) => {
              const result = dispatch.taskResults.find(
                (candidate) => candidate.planItemIndex === item.planItemIndex,
              );
              return (
                <li
                  key={item.planItemIndex}
                  data-status={result?.implementation ?? "unknown"}
                >
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  <div>
                    <strong>{item.title}</strong>
                    <small>
                      {result
                        ? `${result.implementation.replace("_", " ")} · ${result.verification.replace("_", " ")}`
                        : "Result unavailable"}
                    </small>
                    {result?.gaps.length ? <p>{result.gaps.join(" · ")}</p> : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ) : null}
      {conflictPreparation ? (
        <section className="bs-merge-conflicts" aria-labelledby="merge-conflicts-heading">
          <header>
            <div>
              <span className="bs-section-label">Conflict preview</span>
              <h2 id="merge-conflicts-heading">
                Merge blocked in {conflictPreparation.conflicts.length} file
                {conflictPreparation.conflicts.length === 1 ? "" : "s"}
              </h2>
            </div>
            <div className="bs-merge-conflicts__actions">
              <time dateTime={conflictPreparation.checkedAt}>
                {new Date(conflictPreparation.checkedAt).toLocaleString()}
              </time>
              <button
                className="bs-button bs-button--secondary"
                type="button"
                disabled={isBusy}
                onClick={() => void onResolveConflicts(dispatch)}
              >
                <AppIcon icon={GitMergeIcon} />
                {resolveConflictsBusy ? "Starting resolution…" : "Resolve with Codex"}
              </button>
            </div>
          </header>
          <p>
            BacklogSmith checked the accepted package in an isolated worktree. The base
            worktree was not changed. Compare both sides and the overlapping merge result
            before deciding how to revise the package.
          </p>
          <div className="bs-merge-conflicts__heads" aria-label="Conflict snapshot commits">
            <span title={conflictPreparation.baseHead}>
              Base {conflictPreparation.baseHead.slice(0, 8)}
            </span>
            <span title={conflictPreparation.packageHead}>
              Package {conflictPreparation.packageHead.slice(0, 8)}
            </span>
            <span title={conflictPreparation.mergeBase}>
              Common base {conflictPreparation.mergeBase.slice(0, 8)}
            </span>
          </div>
          <ol>
            {conflictPreparation.conflicts.map((conflict, index) => (
              <li key={conflict.path}>
                <details open={index === 0}>
                  <summary>
                    <span>{conflict.path}</span>
                    <span>{conflict.kind}</span>
                  </summary>
                  <div className="bs-merge-conflict__diffs">
                    <section>
                      <h3>Current base changes</h3>
                      <pre><code>{conflict.baseDiff || "No textual diff available."}</code></pre>
                    </section>
                    <section>
                      <h3>Package changes</h3>
                      <pre><code>{conflict.packageDiff || "No textual diff available."}</code></pre>
                    </section>
                    <section>
                      <h3>Merge overlap</h3>
                      <pre><code>{conflict.conflictDiff || "No textual diff available."}</code></pre>
                    </section>
                  </div>
                </details>
              </li>
            ))}
          </ol>
          {conflictPreparation.truncated ? (
            <p role="note">
              This preview was truncated to keep the project snapshot responsive. Open the
              package worktree for the complete Git details.
            </p>
          ) : null}
        </section>
      ) : null}
      {review?.status === "accepted" ? (
        <div className="bs-review__notice" data-status="accepted">
          <strong>
            {conflictPreparation
              ? "The accepted package commit is preserved"
              : "This package is immutable now"}
          </strong>
          <p>{conflictPreparation
            ? "Resolving the conflict starts a new package revision on the checked base. The resolved result must pass an independent review before it can merge."
            : "Add any later requirement through the Task input. It will be planned as a follow-up package instead of rewriting this accepted commit."}</p>
        </div>
      ) : null}
      {review?.summary ? (
        <section className="bs-review__summary" aria-labelledby="review-summary-heading">
          <h2 id="review-summary-heading">Assessment</h2>
          <p>{review.summary}</p>
        </section>
      ) : null}

      {review && review.criteria.length > 0 ? (
        <section className="bs-review__criteria" aria-labelledby="review-criteria-heading">
          <header>
            <div>
              <span className="bs-section-label">Expected vs actual</span>
              <h2 id="review-criteria-heading">Acceptance criteria</h2>
            </div>
            <span>{counts.passed} verified of {counts.total}</span>
          </header>
          <ol className="bs-review-task-list">
            {taskGroups.map((group, taskIndex) => (
              <li key={group.item.planItemIndex}>
                <section className="bs-review-task" data-status={group.status}>
                  <header>
                    <span>{String(taskIndex + 1).padStart(2, "0")}</span>
                    <div>
                      <small>Task {taskIndex + 1}</small>
                      <strong>{group.item.title}</strong>
                      <p>
                        {group.criteria.filter((criterion) =>
                          effectiveReviewCriterionVerdict(criterion) === "passed"
                        ).length} of {group.criteria.length} criteria verified
                      </p>
                    </div>
                    <span>{taskStatusLabels[group.status]}</span>
                  </header>
                  <ol>
                    {group.criteria.map((criterion, criterionIndex) => (
                      <li key={criterion.criterionId}>
                        <CriterionCard
                          busy={isBusy}
                          criterion={criterion}
                          dispatch={dispatch}
                          editable={reviewEditable}
                          index={criterionIndex}
                          onSetVerification={onSetCriterionVerification}
                        />
                      </li>
                    ))}
                  </ol>
                </section>
              </li>
            ))}
            {revisionCriteria.length > 0 ? (
              <li>
                <section
                  className="bs-review-task"
                  data-status={reviewTaskStatus(revisionCriteria)}
                >
                  <header>
                    <span>R</span>
                    <div>
                      <small>Package revisions</small>
                      <strong>Requested changes</strong>
                      <p>{revisionCriteria.length} additional criteria</p>
                    </div>
                    <span>{taskStatusLabels[reviewTaskStatus(revisionCriteria)]}</span>
                  </header>
                  <ol>
                    {revisionCriteria.map((criterion, criterionIndex) => (
                      <li key={criterion.criterionId}>
                        <CriterionCard
                          busy={isBusy}
                          criterion={criterion}
                          dispatch={dispatch}
                          editable={reviewEditable}
                          index={criterionIndex}
                          onSetVerification={onSetCriterionVerification}
                        />
                      </li>
                    ))}
                  </ol>
                </section>
              </li>
            ) : null}
          </ol>
        </section>
      ) : null}

      {review?.status === "completed" || review?.status === "accepted" ? (
        <div className="bs-review__evidence-grid">
          <section>
            <h2>Changed files</h2>
            <ReviewList empty="No changed files were reported." items={review.changedFiles} />
          </section>
          <section>
            <h2>Validation evidence</h2>
            <ReviewList empty="No validation evidence was reported." items={review.validation} />
          </section>
          <section data-risk={review.gaps.length > 0}>
            <h2>Reviewer-reported gaps</h2>
            <ReviewList empty="No gaps were reported by the reviewer." items={review.gaps} />
          </section>
          <section data-risk={review.risks.length > 0}>
            <h2>Risks</h2>
            <ReviewList empty="No remaining risks were reported." items={review.risks} />
          </section>
        </div>
      ) : null}

      {dispatch.finalResponse ? (
        <details className="bs-review__agent-report">
          <summary>Implementation agent report</summary>
          <p>{dispatch.finalResponse}</p>
          <div>
            <section>
              <strong>Claimed validation</strong>
              <ReviewList empty="No validation was claimed." items={dispatch.validation} />
            </section>
            <section>
              <strong>Reported risks</strong>
              <ReviewList empty="No risks were reported." items={dispatch.risks} />
            </section>
          </div>
        </details>
      ) : null}

      {dispatch.revisions.length > 0 ? (
        <details className="bs-review-revisions">
          <summary>
            Previous revisions
            <span>{dispatch.revisions.length}</span>
          </summary>
          <ol>
            {[...dispatch.revisions].reverse().map((revision) => (
              <li key={revision.number}>
                <div>
                  <strong>Revision {revision.number}</strong>
                  <span>
                    {revision.review?.recommendation
                      ? recommendationLabels[revision.review.recommendation]
                      : revision.status}
                  </span>
                </div>
                <ReviewList
                  empty="Initial approved package"
                  items={revision.feedback.map((item) => item.content)}
                />
                {revision.mergePreparation?.conflicts.length ? (
                  <p>
                    Conflict preview against {revision.mergePreparation.baseHead.slice(0, 8)}:
                    {" "}{revision.mergePreparation.conflicts
                      .map((conflict) => conflict.path)
                      .join(", ")}
                  </p>
                ) : null}
                {revision.finalResponse ? <p>{revision.finalResponse}</p> : null}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </section>
  );
}
