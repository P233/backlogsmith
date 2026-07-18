import type {
  DispatchRecord,
  PlanRecord,
  WorkPackage,
} from "../shared/rpc";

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

export function getPackageDisplayState(
  dispatch: Pick<
    DispatchRecord,
    "mergeStatus" | "mergedAt" | "review" | "status"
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
