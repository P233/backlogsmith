import { useEffect, useMemo, useState, type FormEvent } from "react";
import type {
  TaskItem,
  ValidationCheck,
  ValidationSnapshot,
  WorkspaceSnapshot,
} from "../shared/rpc";
import { desktopApi } from "./desktop";

const statusLabels = {
  idle: "Idle",
  running: "Running",
  pass: "Passed",
  warn: "Warning",
  fail: "Failed",
} as const;

function CheckCard({ check }: { check: ValidationCheck }) {
  return (
    <article className="bs-check" data-status={check.status}>
      <span className="bs-check__indicator" aria-hidden="true" />
      <div className="bs-check__content">
        <div className="bs-check__header">
          <h3>{check.title}</h3>
          <span>{statusLabels[check.status]}</span>
        </div>
        <p>{check.detail}</p>
      </div>
    </article>
  );
}

interface TaskRowProps {
  busy: boolean;
  task: TaskItem;
  onDelete: (task: TaskItem) => void;
  onToggle: (task: TaskItem) => void;
}

function TaskRow({ busy, task, onDelete, onToggle }: TaskRowProps) {
  const isDone = task.status === "done";
  return (
    <article className="bs-task" data-status={task.status}>
      <button
        className="bs-task__toggle"
        type="button"
        aria-label={isDone ? `Move ${task.title} back to inbox` : `Mark ${task.title} done`}
        aria-pressed={isDone}
        disabled={busy}
        onClick={() => onToggle(task)}
      >
        <span aria-hidden="true">{isDone ? "✓" : ""}</span>
      </button>
      <div className="bs-task__body">
        <div className="bs-task__heading">
          <h3>{task.title}</h3>
          <time dateTime={task.createdAt}>
            {new Date(task.createdAt).toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
            })}
          </time>
        </div>
        {task.details ? <p>{task.details}</p> : null}
      </div>
      <button
        className="bs-task__delete"
        type="button"
        aria-label={`Delete ${task.title}`}
        disabled={busy}
        onClick={() => onDelete(task)}
      >
        Delete
      </button>
    </article>
  );
}

function App() {
  const [validation, setValidation] = useState<ValidationSnapshot | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [projectPath, setProjectPath] = useState("");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = desktopApi.subscribe(setValidation);
    void desktopApi.getStatus().then(setValidation).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : String(cause));
    });
    return unsubscribe;
  }, []);

  const validationChecks = useMemo(
    () =>
      validation
        ? [validation.database, validation.project, validation.codexCli, validation.appServer]
        : [],
    [validation],
  );
  const inboxTasks = workspace?.tasks.filter((task) => task.status === "inbox") ?? [];
  const doneTasks = workspace?.tasks.filter((task) => task.status === "done") ?? [];
  const isBusy = busyAction !== null;

  async function loadWorkspace() {
    const path = projectPath.trim();
    if (!path) {
      setError("Enter an absolute Git repository path");
      return;
    }
    setError(null);
    setBusyAction("load");
    try {
      const next = await desktopApi.loadWorkspace(path);
      setWorkspace(next);
      setProjectPath(next.project.root);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspace) {
      setError("Open a repository before adding tasks");
      return;
    }
    setError(null);
    setBusyAction("create");
    try {
      setWorkspace(
        await desktopApi.createTask(workspace.project.root, title.trim(), details.trim()),
      );
      setTitle("");
      setDetails("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }

  async function toggleTask(task: TaskItem) {
    if (!workspace) {
      return;
    }
    setError(null);
    setBusyAction(task.id);
    try {
      setWorkspace(
        await desktopApi.setTaskStatus(
          workspace.project.root,
          task.id,
          task.status === "inbox" ? "done" : "inbox",
        ),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }

  async function deleteTask(task: TaskItem) {
    if (!workspace) {
      return;
    }
    if (!window.confirm(`Delete “${task.title}”? This cannot be undone.`)) {
      return;
    }
    setError(null);
    setBusyAction(task.id);
    try {
      setWorkspace(await desktopApi.deleteTask(workspace.project.root, task.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }

  async function runValidation() {
    setError(null);
    setBusyAction("validation");
    try {
      setValidation(
        await desktopApi.runValidation(workspace?.project.root ?? projectPath.trim()),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }

  async function stopAppServer() {
    setError(null);
    setBusyAction("stop");
    try {
      setValidation(await desktopApi.stopAppServer());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <main className="bs-shell">
      <header className="bs-hero">
        <div>
          <p className="bs-eyebrow">BacklogSmith · Local task foundry</p>
          <h1>Turn rough ideas into executable work.</h1>
          <p className="bs-hero__summary">
            Capture changes against the repository that actually exists. Planning and Codex
            dispatch come next.
          </p>
        </div>
        <div className="bs-brand-mark" aria-hidden="true">BS</div>
      </header>

      <section className="bs-project" aria-labelledby="project-heading">
        <div className="bs-project__heading">
          <div>
            <span className="bs-section-label">Workspace</span>
            <h2 id="project-heading">
              {workspace ? workspace.project.name : "Open a Git repository"}
            </h2>
          </div>
          {workspace ? (
            <div className="bs-project__state" aria-label="Current repository state">
              <span>{workspace.project.branch}</span>
              <span>{workspace.project.head.slice(0, 8)}</span>
              <span data-dirty={workspace.project.dirty}>
                {workspace.project.dirty ? "Uncommitted changes" : "Clean"}
              </span>
            </div>
          ) : null}
        </div>
        <div className="bs-project__controls">
          <label className="bs-field">
            <span>Repository path</span>
            <input
              value={projectPath}
              onChange={(event) => {
                const nextPath = event.target.value;
                setProjectPath(nextPath);
                if (workspace && nextPath.trim() !== workspace.project.root) {
                  setWorkspace(null);
                }
              }}
              placeholder="/absolute/path/to/project"
              spellCheck={false}
              disabled={isBusy}
            />
          </label>
          <button
            className="bs-button bs-button--primary"
            type="button"
            disabled={isBusy}
            onClick={() => void loadWorkspace()}
          >
            {busyAction === "load" ? "Opening…" : workspace ? "Refresh repository" : "Open repository"}
          </button>
        </div>
      </section>

      {error ? <div className="bs-error" role="alert">{error}</div> : null}

      <div className="bs-workbench">
        <section className="bs-composer" aria-labelledby="capture-heading">
          <div>
            <span className="bs-section-label">Capture</span>
            <h2 id="capture-heading">Add whatever is on your mind</h2>
            <p>Do not rank or rewrite it yet. The original intent stays intact.</p>
          </div>
          <form onSubmit={(event) => void createTask(event)}>
            <label className="bs-field">
              <span>Task</span>
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="e.g. Make failed imports recoverable"
                maxLength={160}
                required
                disabled={!workspace || isBusy}
              />
            </label>
            <label className="bs-field">
              <span>Notes</span>
              <textarea
                value={details}
                onChange={(event) => setDetails(event.target.value)}
                placeholder="Context, constraints, examples, or just an unfinished thought…"
                maxLength={10_000}
                rows={5}
                disabled={!workspace || isBusy}
              />
            </label>
            <div className="bs-composer__footer">
              <span>{title.length}/160</span>
              <button
                className="bs-button bs-button--primary"
                type="submit"
                disabled={!workspace || isBusy || title.trim().length === 0}
              >
                {busyAction === "create" ? "Adding…" : "Add to inbox"}
              </button>
            </div>
          </form>
        </section>

        <section className="bs-inbox" aria-labelledby="inbox-heading" aria-live="polite">
          <div className="bs-inbox__heading">
            <div>
              <span className="bs-section-label">Inbox</span>
              <h2 id="inbox-heading">Raw tasks</h2>
            </div>
            <span className="bs-count">{inboxTasks.length}</span>
          </div>

          {!workspace ? (
            <div className="bs-empty">
              <strong>No repository selected</strong>
              <p>Open a workspace to see its task inbox.</p>
            </div>
          ) : inboxTasks.length === 0 ? (
            <div className="bs-empty">
              <strong>The inbox is clear</strong>
              <p>Capture the first change without worrying about order.</p>
            </div>
          ) : (
            <div className="bs-task-list">
              {inboxTasks.map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  busy={isBusy}
                  onToggle={(item) => void toggleTask(item)}
                  onDelete={(item) => void deleteTask(item)}
                />
              ))}
            </div>
          )}

          {doneTasks.length > 0 ? (
            <details className="bs-completed">
              <summary>{doneTasks.length} completed</summary>
              <div className="bs-task-list">
                {doneTasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    busy={isBusy}
                    onToggle={(item) => void toggleTask(item)}
                    onDelete={(item) => void deleteTask(item)}
                  />
                ))}
              </div>
            </details>
          ) : null}
        </section>
      </div>

      <details className="bs-diagnostics">
        <summary>
          <span>Integration diagnostics</span>
          <strong data-status={validation?.overall ?? "idle"}>
            {statusLabels[validation?.overall ?? "idle"]}
          </strong>
        </summary>
        <div className="bs-diagnostics__body">
          <div className="bs-diagnostics__actions">
            <p>SQLite, Git, Codex CLI, and App Server remain visible and auditable.</p>
            <div>
              <button
                className="bs-button bs-button--secondary"
                type="button"
                disabled={isBusy}
                onClick={() => void runValidation()}
              >
                {busyAction === "validation" ? "Checking…" : "Run checks"}
              </button>
              <button
                className="bs-button bs-button--ghost"
                type="button"
                disabled={isBusy || validation?.appServer.status === "idle"}
                onClick={() => void stopAppServer()}
              >
                Stop App Server
              </button>
            </div>
          </div>
          <div className="bs-check-grid">
            {validationChecks.map((check) => <CheckCard check={check} key={check.title} />)}
          </div>
        </div>
      </details>
    </main>
  );
}

export default App;
