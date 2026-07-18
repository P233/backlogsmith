import { memo, useMemo } from "react";
import {
  isDispatchRetryable,
  type DispatchRecord,
  type PlanRecord,
  type PlanningState,
  type WorkPackage,
} from "../shared/rpc";
import type { PackageViewModel } from "./package-view-model";

interface PlanViewProps {
  busy: boolean;
  busyPackageId: string | null;
  inspectedPackageLogicalId: string | null;
  onDispatch: (workPackage: WorkPackage) => Promise<void>;
  onInspect: (workPackage: WorkPackage) => void;
  onMerge: (dispatch: DispatchRecord) => Promise<void>;
  onReplan: () => Promise<void>;
  onReview: (dispatch: DispatchRecord) => void;
  packageRows: PackageViewModel[];
  plan: PlanRecord;
  planning: PlanningState;
}

export const PlanView = memo(function PlanView({
  busy,
  busyPackageId,
  inspectedPackageLogicalId,
  onDispatch,
  onInspect,
  onMerge,
  onReplan,
  onReview,
  packageRows,
  plan,
  planning,
}: PlanViewProps) {
  const packageTitleById = useMemo(
    () => new Map(plan.packages.map((workPackage, index) => [
      workPackage.id,
      `${String(index + 1).padStart(2, "0")} · ${workPackage.title}`,
    ])),
    [plan.packages],
  );
  const planStats = useMemo(() => ({
    active: packageRows.filter(({ dispatch }) =>
      dispatch?.status === "starting" ||
      dispatch?.status === "running" ||
      dispatch?.status === "cancelling"
    ).length,
    ready: packageRows.filter(({ dispatch }) => dispatch?.mergeStatus === "ready").length,
  }), [packageRows]);
  const planningLabel = planning.status === "scheduled"
    ? "Plan update queued"
    : planning.status === "running"
      ? "Recompiling plan"
      : planning.status === "failed"
        ? "Planning failed"
        : "Plan is current";

  return (
    <section className="bs-plan" aria-labelledby="plan-heading">
      <header className="bs-plan__header">
        <div className="bs-plan__heading">
          <span className="bs-section-label">{planningLabel}</span>
          <h2 id="plan-heading">{plan.title}</h2>
          <p>{plan.summary}</p>
        </div>
        <div className="bs-plan__toolbar">
          <button
            className="bs-button bs-button--secondary"
            type="button"
            disabled={planning.status === "running" || planning.status === "scheduled"}
            onClick={() => void onReplan()}
          >
            {planning.status === "running" || planning.status === "scheduled"
              ? "Replanning…"
              : "Replan"}
          </button>
          <div className="bs-plan__metrics" aria-label="Plan summary">
            <span><strong>{plan.packages.length}</strong> packages</span>
            {planStats.active > 0 ? (
              <span data-status="running"><strong>{planStats.active}</strong> active</span>
            ) : null}
            {planStats.ready > 0 ? (
              <span data-status="ready"><strong>{planStats.ready}</strong> ready</span>
            ) : null}
          </div>
        </div>
      </header>

      {planning.error ? (
        <div className="bs-plan__planning-error" role="alert">{planning.error}</div>
      ) : null}

      <div className="bs-package-list">
        {packageRows.map(({
          dependenciesReady,
          dispatch,
          displayState,
          index,
          workPackage,
        }) => {
          const active = dispatch?.status === "starting" ||
            dispatch?.status === "running" ||
            dispatch?.status === "cancelling";
          const retryable = dispatch ? isDispatchRetryable(dispatch) : false;
          const readyToMerge = dispatch?.mergeStatus === "ready";
          const reviewAvailable = Boolean(dispatch?.threadId);
          const alreadyDispatched = dispatch && !retryable;
          const inspected = inspectedPackageLogicalId === workPackage.logicalId;
          const dependencyTitles = workPackage.dependsOn.map(
            (id) => packageTitleById.get(id) ?? id,
          );
          const dispatchLabel = busyPackageId === workPackage.id
            ? "Creating worktree…"
            : !dispatch
              ? "Dispatch"
              : retryable
                ? "Retry"
                : dispatch.mergedAt
                  ? "Merged"
                  : readyToMerge
                    ? "Merge"
                    : "Dispatched";

          return (
            <article
              className="bs-package"
              data-mode={workPackage.executionMode}
              data-selected={inspected}
              data-status={displayState.tone}
              key={workPackage.logicalId}
            >
              <div className="bs-package__body">
                <header className="bs-package__heading">
                  <div className="bs-package__badges">
                    <span
                      className="bs-package__index"
                      aria-label={`Package ${index + 1}`}
                    >
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span data-status={displayState.tone}>{displayState.label}</span>
                    {plan.repositoryDirty ? (
                      <span data-status="warn">Base worktree dirty</span>
                    ) : null}
                  </div>
                  <h3>{workPackage.title}</h3>
                  <p>{workPackage.summary}</p>
                </header>
                <div className="bs-package__facts" aria-label="Package summary">
                  <span>{workPackage.tasks.length} tasks</span>
                  <span>{workPackage.executionMode}</span>
                  {dependencyTitles.length > 0 ? (
                    <span title={dependencyTitles.join(", ")}>
                      Depends on {dependencyTitles.join(", ")}
                    </span>
                  ) : (
                    <span>No dependencies</span>
                  )}
                  {dispatch ? (
                    <span title={dispatch.worktreePath}>{dispatch.branch}</span>
                  ) : null}
                </div>
                {!dependenciesReady ? (
                  <p className="bs-package__dependency-note">Merge dependencies first</p>
                ) : null}
              </div>
              <div className="bs-package__actions">
                <div>
                  <button
                    className="bs-button bs-button--ghost"
                    type="button"
                    aria-controls="package-inspector"
                    aria-expanded={inspected}
                    onClick={() => onInspect(workPackage)}
                  >
                    Details
                  </button>
                  {dispatch && reviewAvailable ? (
                    <button
                      className="bs-button bs-button--secondary"
                      type="button"
                      disabled={busy}
                      onClick={() => onReview(dispatch)}
                    >
                      {dispatch.review?.status === "running"
                        ? "Reviewing…"
                        : active
                          ? "Run details"
                          : "Review"}
                    </button>
                  ) : null}
                  <button
                    className="bs-button bs-button--primary"
                    type="button"
                    disabled={
                      busy ||
                      active ||
                      (Boolean(alreadyDispatched) && !readyToMerge) ||
                      !dependenciesReady ||
                      plan.repositoryDirty
                    }
                    onClick={() => {
                      if (dispatch && readyToMerge) {
                        void onMerge(dispatch);
                      } else {
                        void onDispatch(workPackage);
                      }
                    }}
                  >
                    {dispatch && readyToMerge ? "Merge" : dispatchLabel}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {plan.risks.length > 0 ? (
        <details className="bs-plan__risks">
          <summary>
            Risks and assumptions
            <span>{plan.risks.length}</span>
          </summary>
          <ul>{plan.risks.map((risk) => <li key={risk}>{risk}</li>)}</ul>
        </details>
      ) : null}
    </section>
  );
});
