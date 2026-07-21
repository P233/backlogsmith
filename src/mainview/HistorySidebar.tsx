import {
  CheckmarkCircle02Icon,
  Delete02Icon,
  Task01Icon,
  Undo02Icon,
} from "@hugeicons/core-free-icons";
import { useMemo } from "react";
import type { TaskItem } from "../shared/rpc";
import { AppIcon } from "./AppIcon";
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
      <span className="bs-task__done-mark" aria-hidden="true">
        <AppIcon icon={isDone ? CheckmarkCircle02Icon : Task01Icon} size={14} />
      </span>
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
          <AppIcon icon={isDone ? Undo02Icon : CheckmarkCircle02Icon} size={13} />
          {isDone ? "Reopen" : "Complete"}
        </button>
        <button
          className="bs-task__delete"
          type="button"
          aria-label={`Delete ${label}`}
          disabled={busy}
          onClick={() => onDelete(task)}
        >
          <AppIcon icon={Delete02Icon} size={13} />
          Delete
        </button>
      </div>
    </article>
  );
}

interface HistorySidebarProps {
  busy: boolean;
  onClose: () => void;
  onDeleteTask: (task: TaskItem) => void;
  onToggleTask: (task: TaskItem) => void;
  tasks: TaskItem[];
}

export function HistorySidebar({
  busy,
  onClose,
  onDeleteTask,
  onToggleTask,
  tasks,
}: HistorySidebarProps) {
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
    </WorkspacePanel>
  );
}
