import { useEffect, useMemo, useState, type FormEvent } from "react";
import type {
  ApplicationSnapshot,
  DispatchRecord,
  TaskItem,
  ValidationCheck,
  ValidationSnapshot,
} from "../shared/rpc";
import { desktopApi } from "./desktop";
import { DispatchHistory } from "./DispatchHistory";
import { PlanView } from "./PlanView";

const statusLabels = {
  idle: "Idle",
  running: "Running",
  pass: "Passed",
  warn: "Warning",
  fail: "Failed",
} as const;

const MAX_PLAN_TASKS = 30;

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
  selected: boolean;
  selectionDisabled: boolean;
  selectable: boolean;
  task: TaskItem;
  onDelete: (task: TaskItem) => void;
  onSelect: (task: TaskItem) => void;
  onToggle: (task: TaskItem) => void;
}

function TaskRow({
  busy,
  selected,
  selectionDisabled,
  selectable,
  task,
  onDelete,
  onSelect,
  onToggle,
}: TaskRowProps) {
  const isDone = task.status === "done";
  return (
    <article className="bs-task" data-status={task.status}>
      {selectable ? (
        <button
          className="bs-task__select"
          type="button"
          aria-label={selected ? `Deselect ${task.title}` : `Select ${task.title} for planning`}
          aria-pressed={selected}
          disabled={busy || selectionDisabled}
          onClick={() => onSelect(task)}
        >
          <span aria-hidden="true">{selected ? "✓" : ""}</span>
        </button>
      ) : (
        <span className="bs-task__done-mark" aria-hidden="true">✓</span>
      )}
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
      <div className="bs-task__actions">
        <button
          className="bs-task__status-action"
          type="button"
          disabled={busy}
          onClick={() => onToggle(task)}
        >
          {isDone ? "Reopen" : "Done"}
        </button>
        <button
          className="bs-task__delete"
          type="button"
          aria-label={`Delete ${task.title}`}
          disabled={busy}
          onClick={() => onDelete(task)}
        >
          Delete
        </button>
      </div>
    </article>
  );
}

function App() {
  const [validation, setValidation] = useState<ValidationSnapshot | null>(null);
  const [application, setApplication] = useState<ApplicationSnapshot | null>(null);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(() => new Set());
  const [selectedPlanItemIndexes, setSelectedPlanItemIndexes] = useState<Set<number>>(
    () => new Set(),
  );
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribeValidation = desktopApi.subscribeValidation(setValidation);
    const unsubscribeApplication = desktopApi.subscribeApplication(setApplication);
    void desktopApi.getStatus().then(setValidation).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : String(cause));
    });
    void desktopApi.getApplicationState()
      .then((snapshot) => {
        setApplication(snapshot);
        return refreshProjects();
      })
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      unsubscribeValidation();
      unsubscribeApplication();
    };
  }, []);

  const validationChecks = useMemo(
    () =>
      validation
        ? [validation.database, validation.project, validation.codexCli, validation.appServer]
        : [],
    [validation],
  );
  const workspace = application?.workspace ?? null;
  const discoveredProjects = application?.discoveredProjects ?? [];
  const registeredProjects = application?.projects ?? [];
  const registeredRoots = new Set(
    registeredProjects.flatMap((project) =>
      project.worktrees.map((worktree) => worktree.root),
    ),
  );
  const projectSuggestions = discoveredProjects.filter(
    (project) => !registeredRoots.has(project.path),
  );
  const inboxTasks = workspace?.tasks.filter((task) => task.status === "inbox") ?? [];
  const doneTasks = workspace?.tasks.filter((task) => task.status === "done") ?? [];
  const latestPlan = workspace?.plans[0] ?? null;
  const activeDispatch = application?.activeDispatch ?? null;
  const visibleDispatches = workspace
    ? activeDispatch && !workspace.dispatches.some((dispatch) => dispatch.id === activeDispatch.id)
      ? [activeDispatch, ...workspace.dispatches]
      : workspace.dispatches
    : activeDispatch ? [activeDispatch] : [];
  const isBusy = busyAction !== null;
  const selectableInboxTasks = inboxTasks.slice(0, MAX_PLAN_TASKS);
  const allSelectableTasksSelected =
    selectableInboxTasks.length > 0 &&
    selectableInboxTasks.every((task) => selectedTaskIds.has(task.id));

  useEffect(() => {
    setSelectedPlanItemIndexes(new Set());
  }, [latestPlan?.id]);

  async function refreshProjects() {
    setDiscoveryError(null);
    setDiscovering(true);
    try {
      setApplication(await desktopApi.refreshProjects());
    } catch (cause) {
      setDiscoveryError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setDiscovering(false);
    }
  }

  async function openProject(path: string) {
    setError(null);
    setBusyAction("load");
    try {
      setApplication(await desktopApi.openProject(path));
      setSelectedTaskIds(new Set());
      setSelectedPlanItemIndexes(new Set());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }

  async function chooseProjectDirectory() {
    setError(null);
    try {
      const result = await desktopApi.chooseProjectDirectory();
      if (result.path) {
        await openProject(result.path);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  async function selectWorktree(worktreeId: string) {
    setError(null);
    setBusyAction("select-worktree");
    try {
      setApplication(await desktopApi.selectWorktree(worktreeId));
      setSelectedTaskIds(new Set());
      setSelectedPlanItemIndexes(new Set());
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
      setApplication(await desktopApi.createTask(title.trim(), details.trim()));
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
      setApplication(
        await desktopApi.setTaskStatus(
          task.id,
          task.status === "inbox" ? "done" : "inbox",
        ),
      );
      setSelectedTaskIds((current) => {
        const next = new Set(current);
        next.delete(task.id);
        return next;
      });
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
      setApplication(await desktopApi.deleteTask(task.id));
      setSelectedTaskIds((current) => {
        const next = new Set(current);
        next.delete(task.id);
        return next;
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }

  function toggleSelection(task: TaskItem) {
    setSelectedTaskIds((current) => {
      const next = new Set(current);
      if (next.has(task.id)) {
        next.delete(task.id);
      } else if (next.size < MAX_PLAN_TASKS) {
        next.add(task.id);
      }
      return next;
    });
  }

  async function createPlan() {
    if (!workspace || selectedTaskIds.size === 0) {
      return;
    }
    setError(null);
    setBusyAction("plan");
    try {
      setApplication(await desktopApi.createPlan([...selectedTaskIds]));
      setSelectedTaskIds(new Set());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }

  function togglePlanItem(index: number) {
    setSelectedPlanItemIndexes((current) => {
      const next = new Set(current);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  }

  async function dispatchPlan() {
    if (!workspace || !latestPlan || selectedPlanItemIndexes.size === 0) {
      return;
    }
    const itemIndexes = [...selectedPlanItemIndexes].sort((left, right) => left - right);
    const approved = window.confirm(
      `Dispatch ${itemIndexes.length} plan item${itemIndexes.length === 1 ? "" : "s"} to Codex?\n\nCodex will receive workspace-write access to ${workspace.project.root} and may edit files. BacklogSmith will use only ChatGPT subscription authentication and will instruct Codex not to commit.`,
    );
    if (!approved) {
      return;
    }
    setError(null);
    setBusyAction("dispatch");
    try {
      setApplication(await desktopApi.startDispatch(latestPlan.id, itemIndexes));
      setSelectedPlanItemIndexes(new Set());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }

  async function cancelDispatch(dispatch: DispatchRecord) {
    if (!window.confirm("Cancel this running Codex task? Partial file changes may remain.")) {
      return;
    }
    setError(null);
    setBusyAction("cancel-dispatch");
    try {
      setApplication(await desktopApi.cancelDispatch(dispatch.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }

  async function openCodexTask(dispatch: DispatchRecord) {
    setError(null);
    try {
      const result = await desktopApi.openCodexTask(dispatch.id);
      if (!result.opened) {
        throw new Error("Codex could not open this task");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  async function copyCodexTaskId(dispatch: DispatchRecord) {
    if (!dispatch.threadId) {
      return;
    }
    setError(null);
    try {
      await navigator.clipboard.writeText(dispatch.threadId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  async function runValidation() {
    setError(null);
    setBusyAction("validation");
    try {
      setValidation(
        await desktopApi.runValidation(workspace?.project.root ?? ""),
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
            Capture raw changes, then let Codex merge and order the work against a bounded
            snapshot of the repository that actually exists.
          </p>
        </div>
        <div className="bs-brand-mark" aria-hidden="true">BS</div>
      </header>

      <section className="bs-project" aria-labelledby="project-heading">
        <div className="bs-project__heading">
          <div>
            <span className="bs-section-label">Project</span>
            <h2 id="project-heading">
              {workspace ? workspace.project.name : "Choose a Git project"}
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
          <button
            className="bs-button bs-button--secondary"
            type="button"
            disabled={isBusy || discovering}
            onClick={() => void refreshProjects()}
          >
            {discovering ? "Finding projects…" : "Refresh from Codex"}
          </button>
          <button
            className="bs-button bs-button--primary"
            type="button"
            disabled={isBusy}
            onClick={() => void chooseProjectDirectory()}
          >
            Choose folder
          </button>
        </div>
        {discoveryError ? (
          <p className="bs-project__notice" role="status">
            Codex history is unavailable. Choose a folder instead. {discoveryError}
          </p>
        ) : null}
        {registeredProjects.length > 0 ? (
          <div className="bs-project-catalog">
            <span>Projects and worktrees</span>
            <div className="bs-project-list" aria-label="BacklogSmith projects and worktrees">
              {registeredProjects.flatMap((project) =>
                project.worktrees.map((worktree) => (
                  <button
                    className="bs-project-card"
                    data-active={application?.selectedWorktreeId === worktree.id}
                    data-worktree="true"
                    type="button"
                    key={worktree.id}
                    disabled={isBusy || worktree.state !== "available"}
                    onClick={() => void selectWorktree(worktree.id)}
                  >
                    <span>{project.repository.name} · {worktree.branch}</span>
                    <small>{worktree.root}</small>
                    <em data-state={worktree.state}>
                      {worktree.state === "available"
                        ? worktree.dirty ? "Dirty" : "Clean"
                        : worktree.state}
                    </em>
                  </button>
                )),
              )}
            </div>
          </div>
        ) : null}
        {projectSuggestions.length > 0 ? (
          <div className="bs-project-catalog">
            <span>Suggested from Codex history</span>
            <div className="bs-project-list" aria-label="Projects found in Codex">
            {projectSuggestions.map((project) => (
              <button
                className="bs-project-card"
                type="button"
                key={project.path}
                disabled={isBusy}
                onClick={() => void openProject(project.path)}
              >
                <span>{project.name}</span>
                <small>{project.path}</small>
                <time dateTime={project.lastUsedAt}>
                  {new Date(project.lastUsedAt).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })}
                </time>
              </button>
            ))}
            </div>
          </div>
        ) : !discovering && registeredProjects.length === 0 ? (
          <p className="bs-project__notice">
            No readable Git projects were found in Codex history.
          </p>
        ) : null}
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
            <div className="bs-inbox__tools">
              <span className="bs-count">{inboxTasks.length}</span>
              <button
                className="bs-button bs-button--primary"
                type="button"
                disabled={isBusy || activeDispatch !== null || selectedTaskIds.size === 0}
                onClick={() => void createPlan()}
              >
                {busyAction === "plan"
                  ? "Organizing…"
                  : `Organize ${selectedTaskIds.size || "selected"}`}
              </button>
            </div>
          </div>

          {workspace && inboxTasks.length > 0 ? (
            <div className="bs-plan-action" aria-live="polite">
              <span>
                {selectedTaskIds.size === 0
                  ? "Select the tasks Codex should organize."
                  : selectedTaskIds.size === MAX_PLAN_TASKS
                    ? `${MAX_PLAN_TASKS} tasks selected — the maximum per plan.`
                    : `${selectedTaskIds.size} task${selectedTaskIds.size === 1 ? "" : "s"} selected.`}
              </span>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  if (allSelectableTasksSelected) {
                    setSelectedTaskIds(new Set());
                  } else {
                    setSelectedTaskIds(new Set(selectableInboxTasks.map((task) => task.id)));
                  }
                }}
              >
                {allSelectableTasksSelected ? "Clear selection" : "Select up to 30"}
              </button>
            </div>
          ) : null}

          {!workspace ? (
            <div className="bs-empty">
              <strong>No project selected</strong>
              <p>Choose a project to see its task inbox.</p>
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
                  selectable
                  selected={selectedTaskIds.has(task.id)}
                  selectionDisabled={
                    !selectedTaskIds.has(task.id) && selectedTaskIds.size >= MAX_PLAN_TASKS
                  }
                  onSelect={toggleSelection}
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
                    selectable={false}
                    selected={false}
                    selectionDisabled
                    onSelect={toggleSelection}
                    onToggle={(item) => void toggleTask(item)}
                    onDelete={(item) => void deleteTask(item)}
                  />
                ))}
              </div>
            </details>
          ) : null}
        </section>
      </div>

      {latestPlan ? (
        <PlanView
          busy={isBusy || activeDispatch !== null}
          onDispatch={() => void dispatchPlan()}
          onToggleItem={togglePlanItem}
          plan={latestPlan}
          selectedItemIndexes={selectedPlanItemIndexes}
        />
      ) : null}

      {visibleDispatches.length > 0 ? (
        <DispatchHistory
          busy={isBusy}
          dispatches={visibleDispatches}
          onCancel={(dispatch) => void cancelDispatch(dispatch)}
          onCopyThread={(dispatch) => void copyCodexTaskId(dispatch)}
          onOpenThread={(dispatch) => void openCodexTask(dispatch)}
        />
      ) : null}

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
                disabled={
                  isBusy || activeDispatch !== null || validation?.appServer.status === "idle"
                }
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
