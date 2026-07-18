import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import type {
  DispatchRecord,
  ReviewCriterionVerdict,
  ReviewRecommendation,
} from "../shared/rpc";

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
  onDiscuss: (dispatch: DispatchRecord) => void;
  onMerge: (dispatch: DispatchRecord) => Promise<void>;
  onOpenThread: (dispatch: DispatchRecord) => Promise<void>;
  onRequestChanges: (dispatch: DispatchRecord, content: string) => Promise<boolean>;
  onReviewAgain: (dispatch: DispatchRecord) => Promise<void>;
}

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
}: {
  evidence: string[];
  gap: string | null;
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
        <div className="bs-review-criterion__gap">
          <strong>Gap</strong>
          <p>{gap}</p>
        </div>
      ) : null}
    </>
  );
}

export function DispatchReviewView({
  busyAction,
  dispatch,
  onAccept,
  onBack,
  onDiscuss,
  onMerge,
  onOpenThread,
  onRequestChanges,
  onReviewAgain,
}: DispatchReviewViewProps) {
  const [feedback, setFeedback] = useState("");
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
      initial[criterion.verdict] += 1;
    }
    return initial;
  }, [review?.criteria]);
  const isBusy = busyAction !== null;
  const reviewBusy = busyAction === `review:${dispatch.id}` ||
    review?.status === "running";
  const acceptBusy = busyAction === `accept-review:${dispatch.id}`;
  const mergeBusy = busyAction === `merge:${dispatch.id}`;
  const requestChangesBusy = busyAction === `request-changes:${dispatch.id}`;
  const revisionActive = dispatch.status === "starting" || dispatch.status === "running";
  const canRequestChanges = dispatch.threadId !== null &&
    dispatch.mergeCommit === null &&
    dispatch.mergedAt === null &&
    dispatch.review?.status !== "accepted" &&
    (
      dispatch.status === "starting" ||
      dispatch.status === "running" ||
      dispatch.status === "completed" ||
      dispatch.status === "blocked" ||
      dispatch.status === "failed" ||
      dispatch.status === "cancelled" ||
      dispatch.status === "interrupted"
    );
  const canRunReview = dispatch.status === "completed" &&
    dispatch.agentOutcome === "succeeded" &&
    dispatch.pendingFeedback.length === 0 &&
    dispatch.mergedAt === null;

  useEffect(() => {
    headingRef.current?.focus();
  }, [dispatch.id]);

  async function handleRequestChanges(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = feedback.trim();
    if (!content && dispatch.pendingFeedback.length === 0) {
      return;
    }
    if (await onRequestChanges(dispatch, content)) {
      setFeedback("");
    }
  }

  return (
    <section className="bs-review" aria-labelledby="review-heading">
      <header className="bs-review__header">
        <div className="bs-review__heading">
          <button
            className="bs-review__back"
            type="button"
            onClick={onBack}
          >
            <span aria-hidden="true">←</span>
            Plan
          </button>
          <span className="bs-section-label">Acceptance review</span>
          <h1 id="review-heading" ref={headingRef} tabIndex={-1}>
            {dispatch.packageTitle}
          </h1>
          <p>Revision {dispatch.revisionNumber} · {dispatch.mergeDetail}</p>
        </div>
        <div className="bs-review__actions">
          {dispatch.threadId &&
              dispatch.status !== "starting" &&
              dispatch.status !== "running" &&
              dispatch.status !== "cancelling" ? (
            <button
              className="bs-button bs-button--ghost"
              type="button"
              disabled={isBusy}
              onClick={() => onDiscuss(dispatch)}
            >
              Discuss
            </button>
          ) : null}
          {dispatch.threadId && review?.status !== "accepted" && dispatch.mergedAt === null ? (
            <button
              className="bs-button bs-button--ghost"
              type="button"
              disabled={isBusy}
              onClick={() => void onOpenThread(dispatch)}
            >
              Continue in Codex
            </button>
          ) : null}
          {review?.status !== "accepted" && canRunReview ? (
            <button
              className="bs-button bs-button--secondary"
              type="button"
              disabled={isBusy || reviewBusy}
              onClick={() => void onReviewAgain(dispatch)}
            >
              {reviewBusy ? "Reviewing…" : review ? "Review again" : "Run review"}
            </button>
          ) : null}
          {review?.status === "completed" && dispatch.pendingFeedback.length === 0 ? (
            <button
              className="bs-button bs-button--primary"
              type="button"
              disabled={isBusy}
              onClick={() => void onAccept(dispatch)}
            >
              {acceptBusy ? "Preparing commit…" : "Accept & prepare merge"}
            </button>
          ) : null}
          {review?.status === "accepted" && dispatch.mergeStatus === "ready" ? (
            <button
              className="bs-button bs-button--primary"
              type="button"
              disabled={isBusy}
              onClick={() => void onMerge(dispatch)}
            >
              {mergeBusy ? "Merging…" : "Merge into base"}
            </button>
          ) : null}
        </div>
      </header>

      <div
        className="bs-review__status"
        data-recommendation={review?.recommendation ?? "pending"}
        data-status={review?.status ?? "pending"}
      >
        <div className="bs-review__status-primary">
          <span>Review status</span>
          <strong>
            {!review && "Not started"}
            {review?.status === "running" && "Independent review in progress"}
            {review?.status === "failed" && "Review failed"}
            {review?.status === "completed" && review.recommendation &&
              recommendationLabels[review.recommendation]}
            {review?.status === "accepted" && "Accepted by user"}
          </strong>
          <progress
            aria-label={`${counts.passed} of ${counts.total} criteria passed`}
            max={Math.max(counts.total, 1)}
            value={counts.passed}
          />
        </div>
        <div>
          <span>Criteria passed</span>
          <strong>{counts.passed} / {counts.total}</strong>
        </div>
        <div>
          <span>Incomplete</span>
          <strong>{counts.partial + counts.failed}</strong>
        </div>
        <div>
          <span>Unverified</span>
          <strong>{counts.not_verified}</strong>
        </div>
      </div>

      {review?.error ? (
        <div className="bs-review__notice" data-status="failed" role="alert">
          <strong>The report could not be completed</strong>
          <p>{review.error}</p>
        </div>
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
      {review?.status === "accepted" ? (
        <div className="bs-review__notice" data-status="accepted">
          <strong>This package is immutable now</strong>
          <p>
            Add any later requirement through the Task input. It will be planned as a follow-up
            package instead of rewriting this accepted commit.
          </p>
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
          <ol>
            {review.criteria.map((criterion) => (
              <li key={criterion.criterionId}>
                <article className="bs-review-criterion" data-verdict={criterion.verdict}>
                  <div className="bs-review-criterion__marker" aria-hidden="true">
                    {criterion.verdict === "passed" ? "✓" : "•"}
                  </div>
                  <div className="bs-review-criterion__body">
                    <div className="bs-review-criterion__heading">
                      <div>
                        <span>
                          {criterion.source === "revision"
                            ? "Revision request"
                            : `Task ${criterion.planItemIndex + 1}`}
                        </span>
                        <strong>{criterion.planItemTitle}</strong>
                      </div>
                      <span>{verdictLabels[criterion.verdict]}</span>
                    </div>
                    <p className="bs-review-criterion__expectation">{criterion.criterion}</p>
                    {criterion.verdict === "passed" ? (
                      <details className="bs-review-criterion__details">
                        <summary>Evidence</summary>
                        <CriterionEvidence evidence={criterion.evidence} gap={criterion.gap} />
                      </details>
                    ) : (
                      <div className="bs-review-criterion__attention">
                        <CriterionEvidence evidence={criterion.evidence} gap={criterion.gap} />
                      </div>
                    )}
                  </div>
                </article>
              </li>
            ))}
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
            <h2>Remaining gaps</h2>
            <ReviewList empty="No remaining gaps were reported." items={review.gaps} />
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

      {canRequestChanges ? (
        <form className="bs-review-feedback" onSubmit={(event) => void handleRequestChanges(event)}>
          <div className="bs-review-feedback__heading">
            <div>
              <span className="bs-section-label">Package patch</span>
              <h2>Request changes</h2>
            </div>
            <span>Same worktree · same Codex thread · one final commit</span>
          </div>
          <label htmlFor="review-feedback">
            Describe what should change in this package
          </label>
          <textarea
            id="review-feedback"
            value={feedback}
            maxLength={20_000}
            placeholder="Add corrections, missing behavior, or acceptance details…"
            disabled={requestChangesBusy}
            onChange={(event) => setFeedback(event.target.value)}
          />
          <div className="bs-review-feedback__footer">
            <p>
              The complete package will be implemented again and independently reviewed before acceptance.
            </p>
            <button
              className="bs-button bs-button--primary"
              type="submit"
              disabled={
                isBusy ||
                (!feedback.trim() && dispatch.pendingFeedback.length === 0)
              }
            >
              {requestChangesBusy
                ? "Submitting…"
                : revisionActive || review?.status === "running"
                  ? "Queue changes"
                  : dispatch.pendingFeedback.length > 0 && !feedback.trim()
                    ? "Apply queued changes"
                    : "Request changes"}
            </button>
          </div>
        </form>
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
                {revision.finalResponse ? <p>{revision.finalResponse}</p> : null}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </section>
  );
}
