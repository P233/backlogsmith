import type { DispatchRecord } from "../../../shared/contracts";
import type { PackageTone } from "./package-view-model";

const STAGES = ["Plan", "Build", "Review", "Merge"] as const;

type StepState = "done" | "active" | "blocked" | "upcoming";

interface StageRailProps {
  dependenciesReady: boolean;
  dispatch: DispatchRecord | undefined;
  tone: PackageTone;
}

function currentStageIndex(dispatch: DispatchRecord | undefined): number {
  if (!dispatch) {
    return 0;
  }
  if (dispatch.mergedAt) {
    return STAGES.length;
  }
  if (dispatch.review?.status === "accepted" || dispatch.mergeStatus === "ready") {
    return 3;
  }
  if (
    dispatch.review?.status === "running" ||
    dispatch.review?.status === "completed" ||
    dispatch.review?.status === "failed" ||
    dispatch.status === "completed" ||
    dispatch.status === "blocked" ||
    dispatch.status === "failed" ||
    dispatch.status === "interrupted" ||
    dispatch.status === "cancelled"
  ) {
    return 2;
  }
  return 1;
}

export function StageRail({ dependenciesReady, dispatch, tone }: StageRailProps) {
  const current = currentStageIndex(dispatch);
  const blockedAtPlan = !dispatch && !dependenciesReady;

  return (
    <ol className="bs-stage-rail" data-tone={tone} aria-label="Package progress">
      {STAGES.map((stage, index) => {
        const state: StepState =
          index < current
            ? "done"
            : index === current
              ? blockedAtPlan
                ? "blocked"
                : "active"
              : "upcoming";
        return (
          <li className="bs-stage-rail__step" data-state={state} key={stage}>
            <span className="bs-stage-rail__dot" aria-hidden="true" />
            <span className="bs-stage-rail__label">{stage}</span>
          </li>
        );
      })}
    </ol>
  );
}
