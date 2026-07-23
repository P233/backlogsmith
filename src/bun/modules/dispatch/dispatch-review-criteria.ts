import type { DispatchRecord } from "../../../shared/contracts";
export {
  MAX_DISPATCH_FEEDBACK_CHARACTERS,
  MAX_DISPATCH_REVIEW_CRITERIA,
} from "../../../shared/contracts/dispatch";
import {
  MAX_DISPATCH_REVIEW_CRITERIA,
} from "../../../shared/contracts/dispatch";

export interface DispatchCriterionDefinition {
  criterion: string;
  criterionId: string;
  planItemIndex: number;
  planItemTitle: string;
  source: "package" | "revision";
}

export function dispatchCriterionDefinitions(
  dispatch: DispatchRecord,
): DispatchCriterionDefinition[] {
  const packageCriteria = dispatch.items.flatMap((item) =>
    item.acceptanceCriteria.map((criterion, criterionIndex) => ({
      criterion,
      criterionId: `${item.planItemIndex}:${criterionIndex}`,
      planItemIndex: item.planItemIndex,
      planItemTitle: item.title,
      source: "package" as const,
    }))
  );
  const feedbackById = new Map<string, {
    feedback: DispatchRecord["revisionFeedback"][number];
    revisionNumber: number;
  }>();
  for (const revision of dispatch.revisions) {
    for (const feedback of revision.feedback) {
      feedbackById.set(feedback.id, {
        feedback,
        revisionNumber: revision.number,
      });
    }
  }
  for (const feedback of dispatch.revisionFeedback) {
    feedbackById.set(feedback.id, {
      feedback,
      revisionNumber: dispatch.revisionNumber,
    });
  }
  const revisionCriteria = [...feedbackById.values()].map((entry, index) => ({
    criterion: entry.feedback.content,
    criterionId: `revision:${entry.feedback.id}`,
    planItemIndex: dispatch.items.length + index,
    planItemTitle: `Revision ${entry.revisionNumber} request`,
    source: "revision" as const,
  }));
  const definitions = [...packageCriteria, ...revisionCriteria];
  if (definitions.length > MAX_DISPATCH_REVIEW_CRITERIA) {
    throw new Error(
      `A package review supports at most ${MAX_DISPATCH_REVIEW_CRITERIA} acceptance criteria`,
    );
  }
  return definitions;
}
