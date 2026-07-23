import type {
  DispatchFeedback,
  DispatchProblem,
  DispatchRecord,
  DispatchStatus,
  DispatchTaskResult,
  DispatchTransition,
  RepositoryContextSnapshot,
} from "../../../shared/contracts";
import type { DispatchCompletion } from "./contracts";

export function dispatchProblem(
  stage: DispatchProblem["stage"],
  code: string,
  source: DispatchProblem["source"],
  certainty: DispatchProblem["certainty"],
  message: string,
  occurredAt: string,
  technicalDetail: string | null = null,
): DispatchProblem {
  return {
    stage,
    code,
    source,
    certainty,
    message: message.slice(0, 4_000),
    technicalDetail: technicalDetail?.slice(0, 4_000) ?? null,
    occurredAt,
  };
}

export function normalizeTaskResults(
  items: DispatchRecord["items"],
  response: DispatchCompletion,
): {
  problem: { code: string; message: string } | null;
  taskResults: DispatchTaskResult[];
} {
  const validIndexes = new Set(items.map((item) => item.planItemIndex));
  const byIndex = new Map<number, DispatchTaskResult>();
  let invalidReport = false;
  for (const result of response.taskResults) {
    if (!validIndexes.has(result.planItemIndex) || byIndex.has(result.planItemIndex)) {
      invalidReport = true;
      continue;
    }
    byIndex.set(result.planItemIndex, {
      ...result,
      evidence: result.evidence.map((item) => item.slice(0, 2_000)).slice(0, 20),
      gaps: result.gaps.map((item) => item.slice(0, 2_000)).slice(0, 20),
    });
  }
  const taskResults = items.map((item) => byIndex.get(item.planItemIndex) ?? {
    planItemIndex: item.planItemIndex,
    implementation: "unknown" as const,
    verification: "not_run" as const,
    evidence: [],
    gaps: ["The coding agent did not report a result for this task"],
  });
  if (response.outcome !== "succeeded") {
    return { problem: null, taskResults };
  }
  if (invalidReport || byIndex.size !== items.length) {
    return {
      problem: {
        code: "incomplete_task_report",
        message: "Codex reported success without one valid result for every package task",
      },
      taskResults,
    };
  }
  const incomplete = taskResults.find((result) => result.implementation !== "completed");
  if (incomplete) {
    return {
      problem: {
        code: "incomplete_package",
        message: "Codex reported success while one or more package tasks remain incomplete",
      },
      taskResults,
    };
  }
  const unverified = taskResults.find((result) =>
    result.verification === "failed" || result.verification === "not_run"
  );
  if (unverified) {
    return {
      problem: {
        code: "validation_incomplete",
        message: "Codex reported success while required automated validation failed or was not run",
      },
      taskResults,
    };
  }
  return { problem: null, taskResults };
}

export function contextMatches(
  stored: unknown,
  current: RepositoryContextSnapshot,
): boolean {
  return JSON.stringify(stored) === JSON.stringify(current);
}

export function requiresPersistedStartCleanup(dispatch: DispatchRecord): boolean {
  const initialStartWithoutTurn = dispatch.revisionNumber === 1 && dispatch.turnId === null;
  return initialStartWithoutTurn && (
    dispatch.status === "starting" ||
    dispatch.status === "interrupted" ||
    (
      dispatch.threadId === null &&
      dispatch.status === "failed" &&
      dispatch.mergeStatus === "blocked"
    )
  );
}

export function uniqueFeedback(...groups: DispatchFeedback[][]): DispatchFeedback[] {
  return [...new Map(
    groups.flat().map((feedback) => [feedback.id, feedback]),
  ).values()];
}

export function transition(
  dispatch: DispatchRecord,
  status: DispatchStatus,
  at: string,
  initiator: DispatchTransition["initiator"],
  detail: string | null = null,
): DispatchRecord {
  return {
    ...dispatch,
    status,
    updatedAt: at,
    transitions: [...dispatch.transitions, { status, at, initiator, detail }],
  };
}
