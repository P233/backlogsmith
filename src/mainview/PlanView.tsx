import { memo, useMemo } from "react";
import {
  isDispatchRetryable,
  type DispatchRecord,
  type PlanRecord,
  type PlanningState,
  type WorkPackage,
} from "../shared/rpc";

interface PlanViewProps {
  busy: boolean;
  busyPackageId: string | null;
  dispatches: DispatchRecord[];
  onDispatch: (workPackage: WorkPackage) => Promise<void>;
  onMerge: (dispatch: DispatchRecord) => Promise<void>;
  onReplan: () => Promise<void>;
  onReview: (dispatch: DispatchRecord) => void;
  plan: PlanRecord;
  planning: PlanningState;
}

export const PlanView = memo(function PlanView({
  busy,
  busyPackageId,
  dispatches,
  onDispatch,
  onMerge,
  onReplan,
  onReview,
  plan,
  planning,
}: PlanViewProps) {
  const sources = useMemo(
    () => new Map(plan.sourceTasks.map((task) => [task.id, task.content])),
    [plan.sourceTasks],
  );
  const packageDispatches = useMemo(
    () => {
      const latest = new Map<string, DispatchRecord>();
      for (const dispatch of dispatches) {
        if (!latest.has(dispatch.packageLogicalId)) {
          latest.set(dispatch.packageLogicalId, dispatch);
        }
      }
      return latest;
    },
    [dispatches],
  );
  const mergedPackageLogicalIds = useMemo(
    () => new Set(
      dispatches
        .filter((dispatch) => dispatch.mergedAt !== null)
        .map((dispatch) => dispatch.packageLogicalId),
    ),
    [dispatches],
  );
  const logicalIdByPackageId = useMemo(
    () => new Map(plan.packages.map((item) => [item.id, item.logicalId])),
    [plan.packages],
  );

  return (
    <section className="bs-plan" aria-labelledby="plan-heading">
      <header className="bs-plan__header">
        <div>
          <span className="bs-section-label">Current execution plan</span>
          <h2 id="plan-heading">{plan.title}</h2>
          <p>{plan.summary}</p>
        </div>
        <div className="bs-plan__sidebar">
          <dl className="bs-plan__metadata">
            <div>
              <dt>Model</dt>
              <dd>{plan.model}</dd>
            </div>
            <div>
              <dt>Repository</dt>
              <dd>{plan.repositoryHead.slice(0, 8)}{plan.repositoryDirty ? " · dirty" : " · clean"}</dd>
            </div>
            <div>
              <dt>Packages</dt>
              <dd>{plan.packages.length}</dd>
            </div>
            <div>
              <dt>Revision</dt>
              <dd>
                {plan.generationMode === "incremental"
                  ? `Incremental ${plan.incrementalDepth}`
                  : "Full reconciliation"}
              </dd>
            </div>
          </dl>
          <button
            className="bs-button bs-button--secondary"
            type="button"
            disabled={planning.status === "running" || planning.status === "scheduled"}
            onClick={() => void onReplan()}
          >
            {planning.status === "running" || planning.status === "scheduled"
              ? "Replanning…"
              : "Replan now"}
          </button>
        </div>
      </header>

      <div className="bs-package-list">
        {plan.packages.map((workPackage, index) => {
          const dispatch = packageDispatches.get(workPackage.logicalId);
          const dependenciesReady = workPackage.dependsOn.every((id) => {
            const logicalId = logicalIdByPackageId.get(id);
            return logicalId ? mergedPackageLogicalIds.has(logicalId) : false;
          });
          const active = dispatch?.status === "starting" ||
            dispatch?.status === "running" ||
            dispatch?.status === "cancelling";
          const retryable = dispatch ? isDispatchRetryable(dispatch) : false;
          const readyToMerge = dispatch?.mergeStatus === "ready";
          const reviewAvailable = Boolean(dispatch?.threadId);
          const alreadyDispatched = dispatch && !retryable;
          const dispatchLabel = busyPackageId === workPackage.id
            ? "Creating worktree…"
            : !dispatch
              ? "Dispatch package"
              : retryable
                ? "Retry dispatch"
                : dispatch.mergedAt
                  ? "Merged"
                  : dispatch.mergeStatus === "ready"
                    ? "Ready to merge"
                    : "Dispatched";
          return (
            <article
              className="bs-package"
              data-mode={workPackage.executionMode}
              key={workPackage.logicalId}
            >
              <header className="bs-package__header">
                <div className="bs-package__index" aria-hidden="true">
                  {String(index + 1).padStart(2, "0")}
                </div>
                <div className="bs-package__heading">
                  <div className="bs-package__badges">
                    <span>{workPackage.executionMode === "parallel" ? "Parallel" : "Sequential"}</span>
                    <span>One worktree · one commit</span>
                  </div>
                  <h3>{workPackage.title}</h3>
                  <p>{workPackage.summary}</p>
                </div>
                <div className="bs-package__dispatch">
                  {dispatch ? (
                    <div className="bs-package__dispatch-state">
                      <span data-status={dispatch.status}>{dispatch.status}</span>
                      <small title={dispatch.worktreePath}>{dispatch.branch}</small>
                    </div>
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
                    {readyToMerge ? "Merge into base" : dispatchLabel}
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
                          ? "Package details"
                          : "Review report"}
                    </button>
                  ) : null}
                  {!dependenciesReady ? <small>Merge dependencies first</small> : null}
                  {plan.repositoryDirty ? <small>Base worktree must be clean</small> : null}
                </div>
              </header>

              <dl className="bs-package__metadata">
                <div>
                  <dt>Commit</dt>
                  <dd>{workPackage.commitMessage}</dd>
                </div>
                <div>
                  <dt>Depends on</dt>
                  <dd>{workPackage.dependsOn.length > 0 ? workPackage.dependsOn.join(", ") : "None"}</dd>
                </div>
                <div>
                  <dt>Likely files</dt>
                  <dd>{workPackage.likelyFiles.length > 0 ? workPackage.likelyFiles.join(", ") : "Discover during execution"}</dd>
                </div>
              </dl>

              <div className="bs-package__sources" aria-label="Source Inbox entries">
                {workPackage.sourceTaskIds.map((id) => (
                  <span key={id}>{sources.get(id) ?? "Unknown source input"}</span>
                ))}
              </div>

              <ol className="bs-package__tasks">
                {workPackage.tasks.map((task, taskIndex) => (
                  <li key={task.id}>
                    <article className="bs-plan-item">
                      <div className="bs-plan-item__rail">
                        <div className="bs-plan-item__order" aria-hidden="true">
                          {String(taskIndex + 1).padStart(2, "0")}
                        </div>
                      </div>
                      <div className="bs-plan-item__body">
                        <h4>{task.title}</h4>
                        <p className="bs-plan-item__description">{task.description}</p>
                        <details className="bs-plan-item__prompt">
                          <summary>Codex prompt</summary>
                          <p>{task.prompt}</p>
                        </details>
                        <div className="bs-plan-item__acceptance">
                          <h5>Acceptance criteria</h5>
                          <ul>
                            {task.acceptanceCriteria.map((criterion) => (
                              <li key={criterion}>{criterion}</li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </article>
                  </li>
                ))}
              </ol>
            </article>
          );
        })}
      </div>

      {plan.risks.length > 0 ? (
        <aside className="bs-plan__risks" aria-label="Planning risks">
          <h3>Risks and assumptions</h3>
          <ul>{plan.risks.map((risk) => <li key={risk}>{risk}</li>)}</ul>
        </aside>
      ) : null}
    </section>
  );
});
