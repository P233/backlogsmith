import {
  CheckmarkCircle02Icon,
  CodeIcon,
  SearchList01Icon,
  TerminalIcon,
} from "@hugeicons/core-free-icons";
import { memo } from "react";
import type { DispatchRecord } from "../../../shared/contracts";
import { AppIcon } from "../../shared/ui";

type CompletedDispatch = DispatchRecord & { mergedAt: string };

interface CompletedPackagesProps {
  busy: boolean;
  busyOpenDispatchId: string | null;
  dispatches: CompletedDispatch[];
  onOpenCodex: (dispatch: DispatchRecord) => Promise<void>;
  onOpenWorktree: (dispatch: DispatchRecord) => Promise<void>;
  onReview: (dispatch: DispatchRecord) => void;
}

export const CompletedPackages = memo(function CompletedPackages({
  busy,
  busyOpenDispatchId,
  dispatches,
  onOpenCodex,
  onOpenWorktree,
  onReview,
}: CompletedPackagesProps) {
  if (dispatches.length === 0) {
    return null;
  }

  return (
    <section className="bs-completed-packages" aria-labelledby="completed-packages-heading">
      <header className="bs-completed-packages__header">
        <div>
          <span className="bs-section-label">Completed</span>
          <h2 id="completed-packages-heading">Completed packages</h2>
          <p>Verified package commits integrated into this worktree.</p>
        </div>
        <span className="bs-completed-packages__count">
          {dispatches.length} completed
        </span>
      </header>
      <div className="bs-completed-package-list">
        {dispatches.map((dispatch) => (
          <article className="bs-package bs-package--completed" key={dispatch.id}>
            <div className="bs-package__body">
              <header className="bs-package__heading">
                <div className="bs-package__badges">
                  <span className="bs-package__index" aria-hidden="true">
                    <AppIcon icon={CheckmarkCircle02Icon} size={14} />
                  </span>
                  <span data-status="pass">Merged</span>
                </div>
                <h3>{dispatch.packageTitle}</h3>
                <p>{dispatch.mergeDetail}</p>
              </header>
              <div className="bs-package__facts" aria-label="Completed package summary">
                <span>{dispatch.items.length} tasks</span>
                <span>Revision {dispatch.revisionNumber}</span>
                {dispatch.model ? (
                  <span title={`${dispatch.model} · ${dispatch.reasoningEffort ?? "default effort"}`}>
                    {dispatch.model} · {dispatch.reasoningEffort ?? "default effort"}
                  </span>
                ) : null}
                <span>
                  <time dateTime={dispatch.mergedAt}>
                    {new Date(dispatch.mergedAt).toLocaleString()}
                  </time>
                </span>
              </div>
              <div className="bs-package__run" data-status="pass">
                <span className="bs-package__run-indicator" aria-hidden="true" />
                <div>
                  <strong>Integrated</strong>
                  <span title={dispatch.mergeCommit ?? undefined}>
                    {dispatch.mergeCommit
                      ? `Commit ${dispatch.mergeCommit.slice(0, 10)}`
                      : "Merged into the base worktree"}
                  </span>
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
                  {dispatch.threadId ? (
                    <button
                      type="button"
                      disabled={busy}
                      title="Open this package’s existing Codex conversation"
                      onClick={() => void onOpenCodex(dispatch)}
                    >
                      <AppIcon icon={CodeIcon} size={14} />
                      {busyOpenDispatchId === dispatch.id ? "Preparing…" : "Open in Codex"}
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
            <div className="bs-package__actions">
              <div>
                <button
                  className="bs-button bs-button--secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => onReview(dispatch)}
                >
                  <AppIcon icon={SearchList01Icon} />
                  <span>Review report</span>
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
});
