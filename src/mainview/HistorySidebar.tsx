import { useMemo, useState } from "react";
import type { DispatchRecord, TaskItem } from "../shared/rpc";
import { DispatchHistory } from "./DispatchHistory";
import { WorkspacePanel } from "./WorkspacePanel";

interface TaskRowProps {
  busy: boolean;
  task: TaskItem;
  onDelete: (task: TaskItem) => void;
  onToggle: (task: TaskItem) => void;
}

function TaskRow({ busy, task, onDelete, onToggle }: TaskRowProps) {
  const isDone = task.status === "done";
  const label = task.content.replace(/\s+/g, " ").slice(0, 80);
  return (
    <article className="bs-task" data-status={task.status}>
      <span className="bs-task__done-mark" aria-hidden="true">{isDone ? "✓" : "•"}</span>
      <div className="bs-task__body">
        <div className="bs-task__heading">
          <span>{isDone ? "Completed input" : "Open input"}</span>
          <time dateTime={task.createdAt}>
            {new Date(task.createdAt).toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
        </div>
        <p>{task.content}</p>
      </div>
      <div className="bs-task__actions">
        <button
          className="bs-task__status-action"
          type="button"
          disabled={busy}
          onClick={() => onToggle(task)}
        >
          {isDone ? "Reopen" : "Complete"}
        </button>
        <button
          className="bs-task__delete"
          type="button"
          aria-label={`Delete ${label}`}
          disabled={busy}
          onClick={() => onDelete(task)}
        >
          Delete
        </button>
      </div>
    </article>
  );
}

interface HistorySidebarProps {
  busy: boolean;
  dispatches: DispatchRecord[];
  onCancel: (dispatch: DispatchRecord) => void;
  onClose: () => void;
  onCopyThread: (dispatch: DispatchRecord) => void;
  onDeleteTask: (task: TaskItem) => void;
  onMerge: (dispatch: DispatchRecord) => void;
  onOpenThread: (dispatch: DispatchRecord) => void;
  onReview: (dispatch: DispatchRecord) => void;
  onToggleTask: (task: TaskItem) => void;
  tasks: TaskItem[];
}

export function HistorySidebar({
  busy,
  dispatches,
  onCancel,
  onClose,
  onCopyThread,
  onDeleteTask,
  onMerge,
  onOpenThread,
  onReview,
  onToggleTask,
  tasks,
}: HistorySidebarProps) {
  const [section, setSection] = useState<"inputs" | "runs">("inputs");
  const { openCount, submittedTasks } = useMemo(() => ({
    openCount: tasks.filter((task) => task.status === "inbox").length,
    submittedTasks: [...tasks].sort((left, right) =>
      right.createdAt.localeCompare(left.createdAt)
    ),
  }), [tasks]);

  return (
    <WorkspacePanel
      eyebrow="Workspace records"
      id="history-sidebar"
      onClose={onClose}
      title="History"
    >
      <div className="bs-history-sidebar__tabs" aria-label="History sections">
        <button
          type="button"
          aria-pressed={section === "inputs"}
          onClick={() => setSection("inputs")}
        >
          Inputs
          <span>{submittedTasks.length}</span>
        </button>
        <button
          type="button"
          aria-pressed={section === "runs"}
          onClick={() => setSection("runs")}
        >
          Runs
          <span>{dispatches.length}</span>
        </button>
      </div>

      {section === "inputs" ? (
        <section className="bs-submissions" aria-labelledby="submissions-heading">
          <div className="bs-submissions__heading">
            <strong id="submissions-heading">Raw submissions</strong>
            <span>{openCount} open · {submittedTasks.length} total</span>
          </div>
          {submittedTasks.length > 0 ? (
            <div className="bs-task-list">
              {submittedTasks.map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  busy={busy}
                  onToggle={onToggleTask}
                  onDelete={onDeleteTask}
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
      ) : dispatches.length > 0 ? (
        <DispatchHistory
          busy={busy}
          dispatches={dispatches}
          onCancel={onCancel}
          onCopyThread={onCopyThread}
          onMerge={onMerge}
          onOpenThread={onOpenThread}
          onReview={onReview}
        />
      ) : (
        <div className="bs-empty bs-empty--history">
          <strong>No agent runs yet</strong>
          <p>Dispatched packages and their review history will appear here.</p>
        </div>
      )}
    </WorkspacePanel>
  );
}
