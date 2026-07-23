import {
  CheckmarkCircle02Icon,
  Task01Icon,
} from "@hugeicons/core-free-icons";
import { useEffect, useState } from "react";
import type { TaskItem, TaskStatus } from "../../../shared/contracts";
import { AppIcon, WorkspacePanel } from "../../shared/ui";

export interface TaskPlacement {
  index: number;
  title: string;
}

interface TaskRowProps {
  busy: boolean;
  locked: boolean;
  onDelete: (taskId: string) => Promise<boolean>;
  onSetStatus: (taskId: string, status: TaskStatus) => Promise<boolean>;
  onUpdate: (taskId: string, content: string) => Promise<boolean>;
  placements: TaskPlacement[];
  task: TaskItem;
}

const LOCKED_HINT =
  "This entry is being built by a dispatched package. Cancel or finish that package first.";

function TaskRow({
  busy,
  locked,
  onDelete,
  onSetStatus,
  onUpdate,
  placements,
  task,
}: TaskRowProps) {
  const isDone = task.status === "done";
  const [mode, setMode] = useState<"view" | "edit" | "confirm-delete">("view");
  const [draft, setDraft] = useState(task.content);

  // Reconcile local editing state when this task changes underneath (a save or a
  // background snapshot push): leave the editor and re-seed the draft.
  useEffect(() => {
    setMode("view");
    setDraft(task.content);
  }, [task.content, task.updatedAt]);

  async function save() {
    const trimmed = draft.trim();
    if (trimmed.length === 0) {
      return;
    }
    if (await onUpdate(task.id, trimmed)) {
      setMode("view");
    }
  }

  return (
    <article className="bs-task" data-status={task.status}>
      <div className="bs-task__body">
        <div className="bs-task__heading">
          <span className="bs-task__status-badge" data-status={task.status}>
            <AppIcon icon={isDone ? CheckmarkCircle02Icon : Task01Icon} size={12} />
            {isDone ? "Completed" : "Open"}
          </span>
          <time dateTime={task.createdAt}>
            {new Date(task.createdAt).toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
        </div>

        {mode === "edit" ? (
          <div className="bs-task__editor">
            <textarea
              value={draft}
              disabled={busy}
              maxLength={20_000}
              rows={3}
              aria-label="Edit requirement"
              onChange={(event) => setDraft(event.target.value)}
            />
            <div className="bs-task__editor-actions">
              <button
                className="bs-button bs-button--secondary"
                type="button"
                disabled={busy}
                onClick={() => {
                  setDraft(task.content);
                  setMode("view");
                }}
              >
                Cancel
              </button>
              <button
                className="bs-button bs-button--primary"
                type="button"
                disabled={busy || draft.trim().length === 0}
                onClick={() => void save()}
              >
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        ) : (
          <p>{task.content}</p>
        )}

        {placements.length > 0 ? (
          <div className="bs-task__placements">
            <span className="bs-task__placements-label">Compiled into</span>
            {placements.map((placement) => (
              <span
                className="bs-task__placement"
                key={`${placement.index}:${placement.title}`}
              >
                {String(placement.index + 1).padStart(2, "0")} · {placement.title}
              </span>
            ))}
          </div>
        ) : task.status === "inbox" ? (
          <p className="bs-task__unplaced">Not yet compiled into a package</p>
        ) : null}

        {mode === "view" ? (
          <div className="bs-task__actions">
            <button type="button" disabled={busy} onClick={() => setMode("edit")}>
              Edit
            </button>
            <button
              type="button"
              disabled={busy || (locked && !isDone)}
              title={locked && !isDone ? LOCKED_HINT : undefined}
              onClick={() => void onSetStatus(task.id, isDone ? "inbox" : "done")}
            >
              {isDone ? "Reopen" : "Dismiss"}
            </button>
            <button
              type="button"
              data-danger="true"
              disabled={busy || locked}
              title={locked ? LOCKED_HINT : undefined}
              onClick={() => setMode("confirm-delete")}
            >
              Delete
            </button>
          </div>
        ) : mode === "confirm-delete" ? (
          <div className="bs-task__actions bs-task__actions--confirm">
            <span>Delete this entry?</span>
            <button type="button" disabled={busy} onClick={() => setMode("view")}>
              Cancel
            </button>
            <button
              type="button"
              data-danger="true"
              disabled={busy}
              onClick={() => void onDelete(task.id)}
            >
              {busy ? "Deleting…" : "Delete"}
            </button>
          </div>
        ) : null}
      </div>
    </article>
  );
}

interface HistorySidebarProps {
  busyTaskId: string | null;
  lockedTaskIds: ReadonlySet<string>;
  onClose: () => void;
  onDelete: (taskId: string) => Promise<boolean>;
  onSetStatus: (taskId: string, status: TaskStatus) => Promise<boolean>;
  onUpdate: (taskId: string, content: string) => Promise<boolean>;
  placements: Map<string, TaskPlacement[]>;
  tasks: TaskItem[];
}

export function HistorySidebar({
  busyTaskId,
  lockedTaskIds,
  onClose,
  onDelete,
  onSetStatus,
  onUpdate,
  placements,
  tasks,
}: HistorySidebarProps) {
  const openCount = tasks.filter((task) => task.status === "inbox").length;

  return (
    <WorkspacePanel
      eyebrow="Workspace records"
      id="history-sidebar"
      onClose={onClose}
      title="History"
    >
      <section className="bs-submissions" aria-labelledby="submissions-heading">
        <div className="bs-submissions__heading">
          <strong id="submissions-heading">Raw submissions</strong>
          <span>{openCount} open · {tasks.length} total</span>
        </div>
        {tasks.length > 0 ? (
          <div className="bs-task-list">
            {tasks.map((task) => (
              <TaskRow
                busy={busyTaskId === task.id}
                key={task.id}
                locked={lockedTaskIds.has(task.id)}
                onDelete={onDelete}
                onSetStatus={onSetStatus}
                onUpdate={onUpdate}
                placements={placements.get(task.id) ?? []}
                task={task}
              />
            ))}
          </div>
        ) : (
          <div className="bs-empty bs-empty--history">
            <strong>No submissions yet</strong>
            <p>Raw task inputs remain visible here after planning.</p>
          </div>
        )}
      </section>
    </WorkspacePanel>
  );
}
