import {
  CheckmarkCircle02Icon,
  Task01Icon,
} from "@hugeicons/core-free-icons";
import type { TaskItem } from "../../../shared/contracts";
import { AppIcon, WorkspacePanel } from "../../shared/ui";

export interface TaskPlacement {
  index: number;
  title: string;
}

interface TaskRowProps {
  placements: TaskPlacement[];
  task: TaskItem;
}

function TaskRow({ placements, task }: TaskRowProps) {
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
      </div>
    </article>
  );
}

interface HistorySidebarProps {
  onClose: () => void;
  placements: Map<string, TaskPlacement[]>;
  tasks: TaskItem[];
}

export function HistorySidebar({
  onClose,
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
                key={task.id}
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
