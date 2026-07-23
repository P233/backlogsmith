import {
  AlertCircleIcon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  CircleDotIcon,
} from "@hugeicons/core-free-icons";
import { useEffect, useState } from "react";
import { effectiveReviewCriterionVerdict } from "../../../shared/contracts";
import type {
  DispatchRecord,
  DispatchReviewCriterion,
  ReviewCriterionVerdict,
} from "../../../shared/contracts";
import { AppIcon } from "../../shared/ui";
import { ReviewList } from "./ReviewList";

const verdictLabels: Record<ReviewCriterionVerdict, string> = {
  passed: "Passed",
  partial: "Partial",
  failed: "Failed",
  not_verified: "Not verified",
};

export type SetCriterionVerification = (
  dispatch: DispatchRecord,
  criterionId: string,
  verdict: "passed" | "failed" | null,
  evidence: string,
) => Promise<boolean>;

interface ReviewCriterionCardProps {
  busy: boolean;
  criterion: DispatchReviewCriterion;
  dispatch: DispatchRecord;
  editable: boolean;
  index: number;
  onSetVerification: SetCriterionVerification;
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

export function ReviewCriterionCard({
  busy,
  criterion,
  dispatch,
  editable,
  index,
  onSetVerification,
}: ReviewCriterionCardProps) {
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
