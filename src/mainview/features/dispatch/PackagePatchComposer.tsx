import { Edit02Icon } from "@hugeicons/core-free-icons";
import { useState, type FormEvent } from "react";
import type { DispatchRecord } from "../../../shared/contracts";
import { AppIcon } from "../../shared/ui";

interface PackagePatchComposerProps {
  busyAction: string | null;
  dispatch: DispatchRecord;
  onRequestChanges: (dispatch: DispatchRecord, content: string) => Promise<boolean>;
}

function canRequestDispatchChanges(dispatch: DispatchRecord): boolean {
  return dispatch.threadId !== null &&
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
}

export function PackagePatchComposer({
  busyAction,
  dispatch,
  onRequestChanges,
}: PackagePatchComposerProps) {
  const [feedback, setFeedback] = useState("");
  const isBusy = busyAction !== null;
  const requestChangesBusy = busyAction === `request-changes:${dispatch.id}`;
  const revisionActive = dispatch.status === "starting" || dispatch.status === "running";
  const reviewActive = dispatch.review?.status === "running";

  if (!canRequestDispatchChanges(dispatch)) {
    return null;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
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
    <section className="bs-review-patch-dock" aria-label="Package patch">
      <form className="bs-review-feedback" onSubmit={(event) => void submit(event)}>
        <div className="bs-review-feedback__heading">
          <div>
            <span className="bs-section-label">Package patch</span>
            <h2>Request changes</h2>
          </div>
        </div>
        <label className="bs-visually-hidden" htmlFor="review-feedback">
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
            Starts the next revision in this package’s existing worktree and Codex thread.
            A new independent review is required before acceptance.
          </p>
          <button
            className="bs-button bs-button--primary"
            type="submit"
            disabled={
              isBusy ||
              (!feedback.trim() && dispatch.pendingFeedback.length === 0)
            }
          >
            <AppIcon icon={Edit02Icon} />
            {requestChangesBusy
              ? "Submitting…"
              : revisionActive || reviewActive
                ? "Queue changes"
                : dispatch.pendingFeedback.length > 0 && !feedback.trim()
                  ? "Retry revision"
                  : "Request changes"}
          </button>
        </div>
      </form>
    </section>
  );
}
