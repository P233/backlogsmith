import {
  Activity01Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  CodeIcon,
  GitMergeIcon,
  InformationCircleIcon,
  RefreshIcon,
  Rocket01Icon,
  SearchList01Icon,
  StopCircleIcon,
  TerminalIcon,
} from "@hugeicons/core-free-icons";
import { memo, useMemo, useState } from "react";
import {
  deriveDispatchRecovery,
  type DispatchRecord,
  type PlanRecord,
  type PlanningState,
  type WorkPackage,
} from "../../../shared/contracts";
import { AppIcon } from "../../shared/ui";
import {
  currentDispatchActivity,
  getDispatchTaskProgress,
  isDispatchRevisionRetryable,
  StageRail,
  type PackageViewModel,
} from "../dispatch";

const EXECUTE_META = {
  dispatch: { label: "Dispatch", busyLabel: "Creating worktree…", icon: Rocket01Icon },
  "retry-dispatch": { label: "Retry dispatch", busyLabel: "Retrying…", icon: RefreshIcon },
  continue: { label: "Continue package", busyLabel: "Continuing…", icon: RefreshIcon },
  "retry-revision": {
    label: "Retry revision",
    busyLabel: "Retrying revision…",
    icon: RefreshIcon,
  },
};

interface PlanViewProps {
  busy: boolean;
  busyOpenDispatchId: string | null;
  busyPackageId: string | null;
  busyRevisionDispatchId: string | null;
  inspectedPackageLogicalId: string | null;
  onCancel: (dispatch: DispatchRecord) => Promise<void>;
  onContinue: (dispatch: DispatchRecord) => Promise<void>;
  onDispatch: (workPackage: WorkPackage) => void;
  onInspect: (workPackage: WorkPackage) => void;
  onMerge: (dispatch: DispatchRecord) => Promise<void>;
  onOpenCodex: (dispatch: DispatchRecord) => Promise<void>;
  onOpenWorktree: (dispatch: DispatchRecord) => Promise<void>;
  onReplan: () => Promise<void>;
  onRetryRevision: (dispatch: DispatchRecord) => Promise<void>;
  onReview: (dispatch: DispatchRecord) => void;
  packageRows: PackageViewModel[];
  plan: PlanRecord;
  planning: PlanningState;
}

export const PlanView = memo(function PlanView({
  busy,
  busyOpenDispatchId,
  busyPackageId,
  busyRevisionDispatchId,
  inspectedPackageLogicalId,
  onCancel,
  onContinue,
  onDispatch,
  onInspect,
  onMerge,
  onOpenCodex,
  onOpenWorktree,
  onReplan,
  onRetryRevision,
  onReview,
  packageRows,
  plan,
  planning,
}: PlanViewProps) {
  const [dismissedNoticeKey, setDismissedNoticeKey] = useState<string | null>(null);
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
  const planningActive = planning.status === "scheduled" || planning.status === "running";
  const completionNoticeKey = planning.lastResult
    ? `${plan.id}:${planning.lastResult.completedAt}`
    : null;
  const completionMessages = useMemo(() =>
    planning.lastResult?.changes.map((change) => {
      const placements = change.placements.map((placement) =>
        `Package ${String(placement.packageIndex + 1).padStart(2, "0")} · ${placement.packageTitle}`
      );
      if (placements.length === 1) {
        return change.placements[0]!.createdPackage
          ? `Created ${placements[0]} for “${change.taskPreview}”.`
          : `“${change.taskPreview}” was added to ${placements[0]}.`;
      }
      return `“${change.taskPreview}” was split across ${placements.join(", ")}.`;
    }) ?? [], [planning.lastResult]);
  const planningLabel = planning.status === "scheduled"
    ? "Plan update queued"
    : planning.status === "running"
      ? "Recompiling plan"
      : planning.status === "failed"
        ? "Planning failed"
        : planning.lastResult
          ? "Plan updated"
          : "Plan is current";

  return (
    <section className="bs-plan" aria-labelledby="plan-heading">
      {planningActive ? (
        <div className="bs-plan-notice" data-status="running" role="status" aria-live="polite">
          <span className="bs-spinner" aria-hidden="true" />
          <div>
            <strong>
              {planning.status === "scheduled"
                ? "Plan reorganization queued"
                : "Reorganizing tasks"}
            </strong>
            <p>The existing plan remains visible but unavailable until the update finishes.</p>
          </div>
        </div>
      ) : planning.lastResult && completionNoticeKey !== dismissedNoticeKey ? (
        <div className="bs-plan-notice" data-status="complete">
          <span aria-hidden="true"><AppIcon icon={CheckmarkCircle02Icon} size={14} /></span>
          <div role="status">
            <strong>Plan reorganized</strong>
            {completionMessages.length > 0 ? (
              <ul>
                {completionMessages.slice(0, 3).map((message, index) => (
                  <li key={`${index}:${message}`}>{message}</li>
                ))}
                {completionMessages.length > 3 ? (
                  <li>{completionMessages.length - 3} more inputs were placed.</li>
                ) : null}
              </ul>
            ) : (
              <p>
                The plan was reconciled into {planning.lastResult.packageCount} packages.
              </p>
            )}
          </div>
          <button
            className="bs-icon-button bs-plan-notice__close"
            type="button"
            aria-label="Dismiss plan reorganization summary"
            title="Dismiss"
            onClick={() => setDismissedNoticeKey(completionNoticeKey)}
          >
            <AppIcon icon={Cancel01Icon} />
          </button>
        </div>
      ) : null}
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
            disabled={busy || planningActive}
            onClick={() => void onReplan()}
          >
            <AppIcon icon={RefreshIcon} />
            {planning.status === "running" || planning.status === "scheduled"
              ? "Replanning…"
              : "Replan"}
          </button>
          <div className="bs-plan__metrics" aria-label="Plan summary">
            <span><strong>{packageRows.length}</strong> open</span>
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

      {plan.risks.length > 0 ? (
        <details className="bs-plan__risks">
          <summary>
            Risks and assumptions
            <span>{plan.risks.length}</span>
          </summary>
          <ul>{plan.risks.map((risk) => <li key={risk}>{risk}</li>)}</ul>
        </details>
      ) : null}

      <div
        className="bs-package-list"
        data-disabled={planningActive}
        inert={planningActive}
        aria-busy={planningActive}
      >
        {packageRows.length === 0 ? (
          <p className="bs-package-list__empty">All packages in this plan are complete.</p>
        ) : packageRows.map(({
          dependenciesReady,
          dispatch,
          displayState,
          index,
          workPackage,
        }) => {
          const active = dispatch?.status === "starting" ||
            dispatch?.status === "running" ||
            dispatch?.status === "cancelling";
          const currentActivity = dispatch ? currentDispatchActivity(dispatch) : null;
          const recovery = dispatch ? deriveDispatchRecovery(dispatch) : null;
          const retryable = recovery?.kind === "retry_dispatch";
          const continueable = recovery?.kind === "continue_package";
          const revisionRetryable = dispatch
            ? isDispatchRevisionRetryable(dispatch)
            : false;
          const readyToMerge = dispatch?.mergeStatus === "ready";
          const mergeRetryable = recovery?.kind === "retry_merge";
          const reviewAvailable = active || Boolean(dispatch?.threadId);
          const taskProgress = dispatch ? getDispatchTaskProgress(dispatch) : null;
          const inspected = inspectedPackageLogicalId === workPackage.logicalId;
          const dependencyTitles = workPackage.dependsOn.map(
            (id) => packageTitleById.get(id) ?? id,
          );
          const executeKind = !dispatch
            ? "dispatch"
            : revisionRetryable
              ? "retry-revision"
              : continueable
                ? "continue"
                : retryable
                  ? "retry-dispatch"
                  : null;
          const executeMeta = executeKind ? EXECUTE_META[executeKind] : null;
          const executeBusy = busyPackageId === workPackage.id ||
            Boolean(dispatch && busyRevisionDispatchId === dispatch.id);
          const executeBlockedReason =
            executeKind === "dispatch" || executeKind === "retry-dispatch"
              ? !dependenciesReady
                ? "Merge dependencies first"
                : plan.repositoryDirty
                  ? "Commit or stash the base worktree first"
                  : null
              : null;
          const mergeKind = dispatch && !dispatch.mergedAt &&
              (readyToMerge || mergeRetryable)
            ? mergeRetryable
              ? "retry-merge"
              : "merge"
            : null;
          const mergeBlockedReason = mergeKind && plan.repositoryDirty
            ? "Commit or stash the base worktree first"
            : null;
          const restingReason = !executeKind &&
              !mergeKind &&
              !active &&
              dispatch &&
              !dispatch.mergedAt &&
              !reviewAvailable
            ? recovery && recovery.label !== "No action available"
              ? recovery.label
              : "Awaiting your review"
            : null;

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
                <StageRail
                  dependenciesReady={dependenciesReady}
                  dispatch={dispatch}
                  tone={displayState.tone}
                />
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
                  {dispatch?.model ? (
                    <span title={`${dispatch.model} · ${dispatch.reasoningEffort ?? "default effort"}`}>
                      {dispatch.model} · {dispatch.reasoningEffort ?? "default effort"}
                    </span>
                  ) : null}
                </div>
                {dispatch ? (
                  <div className="bs-package__run" data-status={displayState.tone}>
                    <span className="bs-package__run-indicator" aria-hidden="true" />
                    <div>
                      <strong>{displayState.label}</strong>
                      <span aria-live={active ? "polite" : undefined}>
                        Revision {dispatch.revisionNumber} · {active && currentActivity
                          ? currentActivity.title
                          : dispatch.mergeDetail}
                      </span>
                      {taskProgress && dispatch.taskResults.length > 0 ? (
                        <span>
                          {taskProgress.completed} of {taskProgress.total} tasks complete
                          {taskProgress.partial > 0
                            ? ` · ${taskProgress.partial} partial`
                            : ""}
                        </span>
                      ) : null}
                    </div>
                    <div className="bs-package__run-actions">
                      <button
                        type="button"
                        disabled={busy}
                        title={dispatch.worktreePath}
                        onClick={() => void onOpenWorktree(dispatch)}
                      >
                        <AppIcon icon={TerminalIcon} size={14} />
                        Open in Terminal
                      </button>
                      {dispatch.threadId && !active ? (
                        <button
                          type="button"
                          disabled={busy}
                          title="Open this package’s existing Codex conversation"
                          onClick={() => void onOpenCodex(dispatch)}
                        >
                          <AppIcon icon={CodeIcon} size={14} />
                          {busyOpenDispatchId === dispatch.id
                            ? "Preparing…"
                            : "Open in Codex"}
                        </button>
                      ) : null}
                      {active ? (
                        <button
                          type="button"
                          data-danger="true"
                          disabled={busy}
                          onClick={() => void onCancel(dispatch)}
                        >
                          <AppIcon icon={StopCircleIcon} size={14} />
                          Cancel
                        </button>
                      ) : null}
                    </div>
                  </div>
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
                    <AppIcon icon={InformationCircleIcon} />
                    <span>Details</span>
                  </button>
                  {executeMeta ? (
                    <button
                      className="bs-button bs-button--primary"
                      type="button"
                      disabled={busy || active || executeBlockedReason !== null}
                      title={executeBlockedReason ?? undefined}
                      onClick={() => {
                        if (executeKind === "retry-revision" && dispatch) {
                          void onRetryRevision(dispatch);
                        } else if (executeKind === "continue" && dispatch) {
                          void onContinue(dispatch);
                        } else {
                          onDispatch(workPackage);
                        }
                      }}
                    >
                      <AppIcon icon={executeMeta.icon} />
                      <span>{executeBusy ? executeMeta.busyLabel : executeMeta.label}</span>
                    </button>
                  ) : null}
                  {mergeKind && dispatch ? (
                    <button
                      className="bs-button bs-button--merge"
                      type="button"
                      disabled={busy || mergeBlockedReason !== null}
                      title={mergeBlockedReason ??
                        "Make one verified commit and merge into the base worktree"}
                      onClick={() => void onMerge(dispatch)}
                    >
                      <AppIcon icon={GitMergeIcon} />
                      <span>{mergeKind === "retry-merge" ? "Retry merge" : "Merge"}</span>
                    </button>
                  ) : null}
                  {dispatch && reviewAvailable ? (
                    <button
                      className="bs-button bs-button--secondary"
                      type="button"
                      title={active
                        ? "Open this package’s live activity"
                        : "Open this package’s implementation review"}
                      disabled={busy}
                      onClick={() => {
                        if (active) {
                          onInspect(workPackage);
                        } else {
                          onReview(dispatch);
                        }
                      }}
                    >
                      <AppIcon
                        icon={active ? Activity01Icon : SearchList01Icon}
                      />
                      <span>
                        {dispatch.review?.status === "running"
                          ? "Reviewing…"
                          : active
                            ? "Run details"
                            : "Review"}
                      </span>
                    </button>
                  ) : null}
                </div>
                {executeBlockedReason || mergeBlockedReason || restingReason ? (
                  <p
                    className="bs-package__action-hint"
                    data-tone={executeBlockedReason || mergeBlockedReason
                      ? "warn"
                      : "idle"}
                  >
                    {executeBlockedReason ?? mergeBlockedReason ?? restingReason}
                  </p>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>

    </section>
  );
});
