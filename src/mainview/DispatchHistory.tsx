import type { DispatchRecord, DispatchStatus } from "../shared/rpc";

const statusLabels: Record<DispatchStatus, string> = {
  starting: "Starting",
  running: "Running",
  cancelling: "Cancelling",
  cancelled: "Cancelled",
  completed: "Completed",
  failed: "Failed",
  interrupted: "Interrupted",
};

interface DispatchHistoryProps {
  busy: boolean;
  dispatches: DispatchRecord[];
  onCancel: (dispatch: DispatchRecord) => void;
  onCopyThread: (dispatch: DispatchRecord) => void;
  onMerge: (dispatch: DispatchRecord) => void;
  onOpenThread: (dispatch: DispatchRecord) => void;
}

export function DispatchHistory({
  busy,
  dispatches,
  onCancel,
  onCopyThread,
  onMerge,
  onOpenThread,
}: DispatchHistoryProps) {
  return (
    <section className="bs-dispatches" aria-labelledby="dispatches-heading">
      <header className="bs-dispatches__header">
        <div>
          <span className="bs-section-label">Codex activity</span>
          <h2 id="dispatches-heading">Dispatch history</h2>
        </div>
        <span className="bs-count">{dispatches.length}</span>
      </header>
      <div className="bs-dispatch-list">
        {dispatches.map((dispatch) => (
          <article
            className="bs-dispatch"
            data-status={dispatch.status}
            key={dispatch.id}
            aria-live={
              dispatch.status === "running" || dispatch.status === "cancelling"
                ? "polite"
                : undefined
            }
          >
            <div className="bs-dispatch__heading">
              <div>
                <span>{statusLabels[dispatch.status]}</span>
                <h3>{dispatch.packageTitle}</h3>
              </div>
              <time dateTime={dispatch.createdAt}>
                {new Date(dispatch.createdAt).toLocaleString()}
              </time>
            </div>
            <dl className="bs-dispatch__metadata">
              <div>
                <dt>Plan</dt>
                <dd>{dispatch.planTitle}</dd>
              </div>
              <div>
                <dt>Repository</dt>
                <dd>{dispatch.repositoryHead.slice(0, 8)}</dd>
              </div>
              <div>
                <dt>Worktree</dt>
                <dd>{dispatch.branch}</dd>
              </div>
              <div>
                <dt>Thread</dt>
                <dd>{dispatch.threadId?.slice(0, 12) ?? "Not started"}</dd>
              </div>
            </dl>
            {dispatch.threadId ? (
              <div className="bs-dispatch__actions">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onOpenThread(dispatch)}
                >
                  Open in Codex
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onCopyThread(dispatch)}
                >
                  Copy task ID
                </button>
                {dispatch.status === "running" || dispatch.status === "cancelling" ? (
                  <button
                    data-danger="true"
                    type="button"
                    disabled={busy || dispatch.status === "cancelling"}
                    onClick={() => onCancel(dispatch)}
                  >
                    {dispatch.status === "cancelling" ? "Cancelling…" : "Cancel"}
                  </button>
                ) : null}
                {dispatch.mergeStatus === "ready" ? (
                  <button
                    data-merge="true"
                    type="button"
                    disabled={busy}
                    onClick={() => onMerge(dispatch)}
                  >
                    Merge into base
                  </button>
                ) : null}
              </div>
            ) : null}
            <p className="bs-dispatch__merge" data-status={dispatch.mergeStatus}>
              {dispatch.mergeDetail}
            </p>
            {dispatch.finalResponse ? (
              <details className="bs-dispatch__result">
                <summary>Codex result</summary>
                <p>{dispatch.finalResponse}</p>
              </details>
            ) : null}
            {dispatch.error ? <p className="bs-dispatch__error">{dispatch.error}</p> : null}
          </article>
        ))}
      </div>
    </section>
  );
}
