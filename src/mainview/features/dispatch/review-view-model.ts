import { effectiveReviewCriterionVerdict } from "../../../shared/contracts";
import type {
  DispatchItem,
  DispatchReviewCriterion,
  ReviewCriterionVerdict,
} from "../../../shared/contracts";

export type ReviewTaskStatus = "changes_required" | "manual_review" | "passed";

interface ReviewTaskGroup {
  criteria: DispatchReviewCriterion[];
  item: DispatchItem;
  status: ReviewTaskStatus;
}

interface ReviewCriterionCounts extends Record<ReviewCriterionVerdict, number> {
  total: number;
}

interface ReviewProjection {
  counts: ReviewCriterionCounts;
  revisionCriteria: DispatchReviewCriterion[];
  revisionStatus: ReviewTaskStatus;
  taskGroups: ReviewTaskGroup[];
  verifiedTaskCount: number;
}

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

export function buildReviewProjection(
  items: DispatchItem[],
  criteria: DispatchReviewCriterion[],
): ReviewProjection {
  const counts: ReviewCriterionCounts = {
    failed: 0,
    not_verified: 0,
    partial: 0,
    passed: 0,
    total: criteria.length,
  };
  for (const criterion of criteria) {
    counts[effectiveReviewCriterionVerdict(criterion)] += 1;
  }
  const taskGroups = items.map((item) => {
    const taskCriteria = criteria.filter((criterion) =>
      criterion.source === "package" &&
      criterion.planItemIndex === item.planItemIndex
    );
    return {
      criteria: taskCriteria,
      item,
      status: reviewTaskStatus(taskCriteria),
    };
  });
  const revisionCriteria = criteria.filter((criterion) =>
    criterion.source === "revision"
  );
  return {
    counts,
    revisionCriteria,
    revisionStatus: reviewTaskStatus(revisionCriteria),
    taskGroups,
    verifiedTaskCount: taskGroups.filter((group) =>
      group.criteria.length > 0 && group.status === "passed"
    ).length,
  };
}
