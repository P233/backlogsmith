import { describe, expect, test } from "bun:test";
import {
  deriveDispatchRecovery,
  type DispatchRecord,
} from "../../../../../src/shared/contracts";

type RecoveryInput = Parameters<typeof deriveDispatchRecovery>[0];

function recoveryInput(
  overrides: Partial<RecoveryInput> = {},
): RecoveryInput {
  return {
    agentOutcome: null,
    mergePreparation: null,
    mergeStatus: "unavailable",
    mergedAt: null,
    pendingFeedback: [],
    problem: null,
    review: null,
    status: "running",
    threadId: "thread-1",
    turnId: "turn-1",
    ...overrides,
  };
}

describe("deriveDispatchRecovery", () => {
  test("continues a failed package in its existing thread", () => {
    expect(deriveDispatchRecovery(recoveryInput({ status: "failed" }))).toEqual({
      kind: "continue_package",
      label: "Continue package",
    });
  });

  test("does not duplicate an uncertain writer", () => {
    expect(deriveDispatchRecovery(recoveryInput({
      status: "starting",
      turnId: null,
      problem: {
        stage: "startup",
        code: "start_uncertain",
        source: "codex",
        certainty: "uncertain",
        message: "Codex may have started this turn",
        technicalDetail: null,
        occurredAt: "2026-07-22T10:00:00.000Z",
      },
    }))).toEqual({
      kind: "reconnect",
      label: "Check status",
    });
  });

  test("retries a confirmed unused startup after cleanup", () => {
    expect(deriveDispatchRecovery(recoveryInput({
      status: "failed",
      threadId: null,
      turnId: null,
    }))).toEqual({
      kind: "retry_dispatch",
      label: "Retry dispatch",
    });
  });

  test("routes downstream failures to their owning stage", () => {
    const failedReview = {
      status: "failed",
    } as DispatchRecord["review"];
    expect(deriveDispatchRecovery(recoveryInput({
      status: "completed",
      agentOutcome: "succeeded",
      review: failedReview,
    })).kind).toBe("retry_review");

    const acceptedReview = {
      status: "accepted",
    } as DispatchRecord["review"];
    expect(deriveDispatchRecovery(recoveryInput({
      status: "completed",
      agentOutcome: "succeeded",
      review: acceptedReview,
      mergeStatus: "blocked",
      mergePreparation: {
        baseHead: "abc123",
        packageHead: "def456",
        mergeBase: "abc123",
        checkedAt: "2026-07-22T10:00:00.000Z",
        conflicts: [{
          path: "src/feature.ts",
          kind: "both modified",
          baseDiff: "base",
          packageDiff: "package",
          conflictDiff: "conflict",
        }],
        truncated: false,
      },
    }))).toEqual({
      kind: "resolve_conflicts",
      label: "Resolve conflicts",
    });
  });
});
