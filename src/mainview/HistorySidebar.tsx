import {
  CheckmarkCircle02Icon,
  Task01Icon,
} from "@hugeicons/core-free-icons";
import type { TaskItem } from "../shared/rpc";
import { AppIcon } from "./AppIcon";
import { WorkspacePanel } from "./WorkspacePanel";

interface TaskRowProps {
  task: TaskItem;
}

function TaskRow({ task }: TaskRowProps) {
  const isDone = task.status === "done";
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
        <p>{task.content}</p>
      </div>
    </article>
  );
}

interface HistorySidebarProps {
  onClose: () => void;
  tasks: TaskItem[];
}

export function HistorySidebar({
  onClose,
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
              <TaskRow key={task.id} task={task} />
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
