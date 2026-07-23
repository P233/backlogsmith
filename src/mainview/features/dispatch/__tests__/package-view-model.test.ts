import { describe, expect, test } from "bun:test";
import type { DispatchRecord } from "../../../../shared/contracts";
import {
  buildCompletedPackageDispatches,
  getDispatchTaskProgress,
  getPackageDisplayState,
  isDispatchRevisionRetryable,
  isDispatchUnmerged,
} from "../package-view-model";

type DisplayDispatch = Pick<
  DispatchRecord,
  "mergePreparation" | "mergeStatus" | "mergedAt" | "problem" | "review" | "status"
>;

function dispatchWith(
  overrides: Partial<DisplayDispatch> = {},
): DisplayDispatch {
  return {
    mergePreparation: null,
    mergeStatus: "unavailable",
    mergedAt: null,
    problem: null,
    review: null,
    status: "completed",
    ...overrides,
  };
}

describe("getPackageDisplayState", () => {
  test("uses dependency readiness before a package is dispatched", () => {
    expect(getPackageDisplayState(undefined, false)).toEqual({
      label: "Waiting for dependencies",
      tone: "warn",
    });
    expect(getPackageDisplayState(undefined, true)).toEqual({
      label: "Package ready",
      tone: "ready",
    });
  });

  test("keeps an active dispatch visible when dependencies are not ready", () => {
    expect(
      getPackageDisplayState(dispatchWith({ status: "running" }), false),
    ).toEqual({
      label: "running",
      tone: "running",
    });
  });

  test("surfaces uncertain startup without implying a safe retry", () => {
    expect(getPackageDisplayState(dispatchWith({
      status: "starting",
      problem: {
        stage: "startup",
        code: "start_uncertain",
        source: "codex",
        certainty: "uncertain",
        message: "Codex may have started this turn",
        technicalDetail: null,
        occurredAt: "2026-07-22T10:00:00.000Z",
      },
    }), true)).toEqual({
      label: "Status uncertain",
      tone: "warn",
    });
  });

  test("keeps merged state visible when dependencies are not ready", () => {
    expect(
      getPackageDisplayState(dispatchWith({ mergedAt: "2026-07-18T00:00:00.000Z" }), false),
    ).toEqual({
      label: "Merged",
      tone: "pass",
    });
  });

  test("surfaces a prepared merge conflict as package attention", () => {
    expect(getPackageDisplayState(dispatchWith({
      mergeStatus: "blocked",
      mergePreparation: {
        baseHead: "abc123",
        packageHead: "def456",
        mergeBase: "abc123",
        checkedAt: "2026-07-18T00:00:00.000Z",
        conflicts: [{
          path: "src/feature.ts",
          kind: "Both modified",
          baseDiff: "base",
          packageDiff: "package",
          conflictDiff: "conflict",
        }],
        truncated: false,
      },
    }), true)).toEqual({
      label: "Merge conflict",
      tone: "fail",
    });
  });
});

describe("isDispatchRevisionRetryable", () => {
  const retryableDispatch = {
    mergeCommit: null,
    mergedAt: null,
    pendingFeedback: [{
      id: "feedback-1",
      content: "Preserved revision feedback",
      requestedAt: "2026-07-21T00:00:00.000Z",
    }],
    review: null,
    status: "blocked" as const,
    threadId: "thread-1",
    turnId: "turn-2",
  };

  test("exposes preserved feedback without making uncertain turns retryable", () => {
    expect(isDispatchRevisionRetryable(retryableDispatch)).toBe(true);
    expect(isDispatchRevisionRetryable({
      ...retryableDispatch,
      pendingFeedback: [],
    })).toBe(false);
    expect(isDispatchRevisionRetryable({
      ...retryableDispatch,
      turnId: null,
    })).toBe(false);
  });
});

describe("buildCompletedPackageDispatches", () => {
  test("lists the latest merged package for the selected base worktree", () => {
    const dispatches = [
      {
        id: "package-a-old",
        baseWorktreeId: "base-1",
        packageLogicalId: "package-a",
        mergedAt: "2026-07-20T10:00:00.000Z",
      },
      {
        id: "package-b",
        baseWorktreeId: "base-1",
        packageLogicalId: "package-b",
        mergedAt: "2026-07-20T11:00:00.000Z",
      },
      {
        id: "package-a-new",
        baseWorktreeId: "base-1",
        packageLogicalId: "package-a",
        mergedAt: "2026-07-20T12:00:00.000Z",
      },
      {
        id: "package-c-open",
        baseWorktreeId: "base-1",
        packageLogicalId: "package-c",
        mergedAt: null,
      },
      {
        id: "package-d-other-worktree",
        baseWorktreeId: "base-2",
        packageLogicalId: "package-d",
        mergedAt: "2026-07-20T13:00:00.000Z",
      },
    ];

    expect(buildCompletedPackageDispatches(dispatches, "base-1").map(
      (dispatch) => dispatch.id,
    )).toEqual(["package-a-new", "package-b"]);
    expect(buildCompletedPackageDispatches(dispatches, null)).toEqual([]);
  });
});

describe("isDispatchUnmerged", () => {
  test("keeps both undispatched and active packages in the open plan", () => {
    expect(isDispatchUnmerged(undefined)).toBe(true);
    expect(isDispatchUnmerged({ mergedAt: null })).toBe(true);
    expect(isDispatchUnmerged({ mergedAt: "2026-07-20T12:00:00.000Z" })).toBe(false);
  });
});

describe("getDispatchTaskProgress", () => {
  test("counts completed, partial, manual and unreported task results", () => {
    expect(getDispatchTaskProgress({
      items: [0, 1, 2, 3].map((planItemIndex) => ({
        planItemIndex,
        title: `Task ${planItemIndex + 1}`,
        prompt: "Implement it",
        acceptanceCriteria: ["It works"],
      })),
      taskResults: [{
        planItemIndex: 0,
        implementation: "completed",
        verification: "passed",
        evidence: ["Tests passed"],
        gaps: [],
      }, {
        planItemIndex: 1,
        implementation: "completed",
        verification: "manual_required",
        evidence: [],
        gaps: ["Preview manually"],
      }, {
        planItemIndex: 2,
        implementation: "partial",
        verification: "not_run",
        evidence: [],
        gaps: ["Incomplete"],
      }],
    })).toEqual({
      completed: 2,
      manualRequired: 1,
      partial: 1,
      total: 4,
      unknown: 1,
    });
  });
});
