import { describe, expect, test } from "bun:test";
import type {
  DispatchItem,
  DispatchReviewCriterion,
} from "../../../../shared/contracts";
import { buildReviewProjection } from "../review-view-model";

const items: DispatchItem[] = [
  {
    planItemIndex: 0,
    title: "First task",
    prompt: "Implement the first task",
    acceptanceCriteria: ["First criterion"],
  },
  {
    planItemIndex: 1,
    title: "Second task",
    prompt: "Implement the second task",
    acceptanceCriteria: ["Second criterion"],
  },
  {
    planItemIndex: 2,
    title: "Unreviewed task",
    prompt: "Implement the unreviewed task",
    acceptanceCriteria: [],
  },
];

function criterion(
  criterionId: string,
  overrides: Partial<DispatchReviewCriterion> = {},
): DispatchReviewCriterion {
  return {
    criterionId,
    source: "package",
    planItemIndex: 0,
    planItemTitle: "First task",
    criterion: criterionId,
    verdict: "passed",
    evidence: ["Verified"],
    gap: null,
    gapKind: null,
    manualVerification: null,
    ...overrides,
  };
}

describe("review view model", () => {
  test("counts effective verdicts including manual verification", () => {
    const projection = buildReviewProjection(items, [
      criterion("passed"),
      criterion("manual-pass", {
        verdict: "not_verified",
        gap: "Check the interaction",
        gapKind: "verification",
        manualVerification: {
          evidence: "Interaction verified",
          verifiedAt: "2026-07-23T12:00:00.000Z",
          verdict: "passed",
        },
      }),
      criterion("failed", { verdict: "failed" }),
      criterion("partial", { verdict: "partial" }),
    ]);

    expect(projection.counts).toEqual({
      failed: 1,
      not_verified: 0,
      partial: 1,
      passed: 2,
      total: 4,
    });
  });

  test("groups package criteria while keeping revision criteria separate", () => {
    const projection = buildReviewProjection(items, [
      criterion("first"),
      criterion("second", {
        planItemIndex: 1,
        planItemTitle: "Second task",
        verdict: "not_verified",
      }),
      criterion("revision", {
        source: "revision",
        planItemIndex: -1,
        planItemTitle: "Requested changes",
        verdict: "failed",
      }),
    ]);

    expect(projection.taskGroups.map((group) => ({
      criteria: group.criteria.map((item) => item.criterionId),
      item: group.item.planItemIndex,
      status: group.status,
    }))).toEqual([
      { criteria: ["first"], item: 0, status: "passed" },
      { criteria: ["second"], item: 1, status: "manual_review" },
      { criteria: [], item: 2, status: "passed" },
    ]);
    expect(projection.revisionCriteria.map((item) => item.criterionId)).toEqual([
      "revision",
    ]);
    expect(projection.revisionStatus).toBe("changes_required");
  });

  test("counts only reviewed tasks as verified", () => {
    const projection = buildReviewProjection(items, [criterion("first")]);

    expect(projection.verifiedTaskCount).toBe(1);
  });
});
