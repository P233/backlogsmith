import type {
  DispatchRecord,
  PlanRecord,
  WorkPackage,
} from "../../../shared/contracts";

export type PackageTone = "idle" | "running" | "pass" | "ready" | "warn" | "fail";

export interface PackageViewModel {
  dependenciesReady: boolean;
  dispatch: DispatchRecord | undefined;
  displayState: {
    label: string;
    tone: PackageTone;
  };
  index: number;
  workPackage: WorkPackage;
}

export interface DispatchTaskProgress {
  completed: number;
  manualRequired: number;
  partial: number;
  total: number;
  unknown: number;
}

export function getDispatchTaskProgress(
  dispatch: Pick<DispatchRecord, "items" | "taskResults">,
): DispatchTaskProgress {
  const results = new Map(
    dispatch.taskResults.map((result) => [result.planItemIndex, result]),
  );
  let completed = 0;
  let manualRequired = 0;
  let partial = 0;
  let unknown = 0;
  for (const item of dispatch.items) {
    const result = results.get(item.planItemIndex);
    if (!result || result.implementation === "unknown" ||
      result.implementation === "not_started") {
      unknown += 1;
    } else if (result.implementation === "partial") {
      partial += 1;
    } else {
      completed += 1;
    }
    if (result?.verification === "manual_required") {
      manualRequired += 1;
    }
  }
  return {
    completed,
    manualRequired,
    partial,
    total: dispatch.items.length,
    unknown,
  };
}

type CompletedDispatchCandidate = Pick<
  DispatchRecord,
  "baseWorktreeId" | "id" | "mergedAt" | "packageLogicalId"
>;

export function buildCompletedPackageDispatches<T extends CompletedDispatchCandidate>(
  dispatches: readonly T[],
  baseWorktreeId: string | null,
): Array<T & { mergedAt: string }> {
  if (!baseWorktreeId) {
    return [];
  }
  const completed = dispatches
    .filter((dispatch): dispatch is T & { mergedAt: string } =>
      dispatch.baseWorktreeId === baseWorktreeId && dispatch.mergedAt !== null
    )
    .sort((left, right) =>
      right.mergedAt.localeCompare(left.mergedAt) || right.id.localeCompare(left.id)
    );
  const latestByPackage = new Map<string, T & { mergedAt: string }>();
  for (const dispatch of completed) {
    if (!latestByPackage.has(dispatch.packageLogicalId)) {
      latestByPackage.set(dispatch.packageLogicalId, dispatch);
    }
  }
  return [...latestByPackage.values()];
}

export function isDispatchUnmerged(
  dispatch: Pick<DispatchRecord, "mergedAt"> | undefined,
): boolean {
  return dispatch === undefined || dispatch.mergedAt === null;
}

export function isDispatchRevisionRetryable(
  dispatch: Pick<
    DispatchRecord,
    | "mergeCommit"
    | "mergedAt"
    | "pendingFeedback"
    | "review"
    | "status"
    | "threadId"
    | "turnId"
  >,
): boolean {
  return dispatch.threadId !== null &&
    dispatch.turnId !== null &&
    dispatch.mergeCommit === null &&
    dispatch.mergedAt === null &&
    dispatch.pendingFeedback.length > 0 &&
    dispatch.review?.status !== "accepted" &&
    dispatch.review?.status !== "running" &&
    (
      dispatch.status === "completed" ||
      dispatch.status === "blocked" ||
      dispatch.status === "failed" ||
      dispatch.status === "cancelled" ||
      dispatch.status === "interrupted"
    );
}

export function getPackageDisplayState(
  dispatch: Pick<
    DispatchRecord,
    "mergePreparation" | "mergeStatus" | "mergedAt" | "problem" | "review" | "status"
  > | undefined,
  dependenciesReady: boolean,
): PackageViewModel["displayState"] {
  if (!dispatch) {
    return dependenciesReady
      ? { label: "Package ready", tone: "ready" }
      : { label: "Waiting for dependencies", tone: "warn" };
  }
  if (dispatch.mergedAt) {
    return { label: "Merged", tone: "pass" };
  }
  if (dispatch.problem?.certainty === "uncertain") {
    return { label: "Status uncertain", tone: "warn" };
  }
  if (
    dispatch.mergeStatus === "blocked" &&
    dispatch.mergePreparation?.conflicts.length
  ) {
    return { label: "Merge conflict", tone: "fail" };
  }
  if (dispatch.mergeStatus === "ready") {
    return { label: "Ready to merge", tone: "ready" };
  }
  if (dispatch.review?.status === "running") {
    return { label: "Reviewing", tone: "running" };
  }
  if (dispatch.review?.status === "accepted") {
    return { label: "Review accepted", tone: "pass" };
  }
  if (dispatch.review?.status === "failed") {
    return { label: "Review failed", tone: "fail" };
  }
  if (dispatch.review?.status === "completed") {
    return {
      label: dispatch.review.recommendation === "approve"
        ? "Review complete"
        : "Review needs attention",
      tone: dispatch.review.recommendation === "approve" ? "pass" : "warn",
    };
  }
  if (
    dispatch.status === "failed" ||
    dispatch.status === "blocked" ||
    dispatch.status === "cancelled" ||
    dispatch.status === "interrupted"
  ) {
    return { label: dispatch.status, tone: "fail" };
  }
  if (
    dispatch.status === "starting" ||
    dispatch.status === "running" ||
    dispatch.status === "cancelling"
  ) {
    return { label: dispatch.status, tone: "running" };
  }
  return { label: "Awaiting review", tone: "idle" };
}

export function buildPackageViewModels(
  plan: PlanRecord,
  dispatches: DispatchRecord[],
): PackageViewModel[] {
  const latestDispatches = new Map<string, DispatchRecord>();
  for (const dispatch of dispatches) {
    if (!latestDispatches.has(dispatch.packageLogicalId)) {
      latestDispatches.set(dispatch.packageLogicalId, dispatch);
    }
  }
  const mergedPackageLogicalIds = new Set(
    dispatches
      .filter((dispatch) => dispatch.mergedAt !== null)
      .map((dispatch) => dispatch.packageLogicalId),
  );
  const logicalIdByPackageId = new Map(
    plan.packages.map((workPackage) => [workPackage.id, workPackage.logicalId]),
  );

  return plan.packages.map((workPackage, index) => {
    const dispatch = latestDispatches.get(workPackage.logicalId);
    const dependenciesReady = workPackage.dependsOn.every((id) => {
      const logicalId = logicalIdByPackageId.get(id);
      return logicalId ? mergedPackageLogicalIds.has(logicalId) : false;
    });
    return {
      dependenciesReady,
      dispatch,
      displayState: getPackageDisplayState(dispatch, dependenciesReady),
      index,
      workPackage,
    };
  });
}
