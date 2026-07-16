import { useEffect, useMemo, useState, type FormEvent } from "react";
import type {
  ApplicationSnapshot,
  DispatchRecord,
  TaskItem,
  ValidationCheck,
  ValidationSnapshot,
  WorkPackage,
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
  const label = task.content.replace(/\s+/g, " ").slice(0, 80);
  return (
    <article className="bs-task" data-status={task.status}>
      <span className="bs-task__done-mark" aria-hidden="true">{isDone ? "✓" : "•"}</span>
      <div className="bs-task__body">
        <div className="bs-task__heading">
          <span>Raw input</span>
          <time dateTime={task.createdAt}>
            {new Date(task.createdAt).toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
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
          {isDone ? "Reopen" : "Done"}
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

function App() {
  const [validation, setValidation] = useState<ValidationSnapshot | null>(null);
  const [application, setApplication] = useState<ApplicationSnapshot | null>(null);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [content, setContent] = useState("");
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
    () => validation
      ? [validation.database, validation.project, validation.codexCli, validation.appServer]
      : [],
    [validation],
  );
  const workspace = application?.workspace ?? null;
  const planning = application?.planning ?? { status: "idle" as const, requestedAt: null, error: null };
  const discoveredProjects = application?.discoveredProjects ?? [];
  const registeredProjects = application?.projects ?? [];
  const registeredRoots = new Set(
    registeredProjects.flatMap((project) => project.worktrees.map((worktree) => worktree.root)),
  );
  const projectSuggestions = discoveredProjects.filter(
    (project) => !registeredRoots.has(project.path),
  );
  const inboxTasks = workspace?.tasks.filter((task) => task.status === "inbox") ?? [];
  const doneTasks = workspace?.tasks.filter((task) => task.status === "done") ?? [];
  const currentPlan = workspace?.currentPlan ?? null;
  const activeDispatches = application?.activeDispatches ?? [];
  const visibleDispatches = workspace
    ? [
        ...activeDispatches,
        ...workspace.dispatches.filter(
          (dispatch) => !activeDispatches.some((active) => active.id === dispatch.id),
        ),
      ]
    : activeDispatches;
  const isBusy = busyAction !== null;
  const busyPackageId = busyAction?.startsWith("dispatch:")
    ? busyAction.slice("dispatch:".length)
    : null;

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
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspace) {
      setError("Open a repository before adding requirements");
      return;
    }
    setError(null);
    setBusyAction("create");
    try {
      setApplication(await desktopApi.createTask(content.trim()));
      setContent("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }

  async function toggleTask(task: TaskItem) {
    setError(null);
    setBusyAction(task.id);
    try {
      setApplication(
        await desktopApi.setTaskStatus(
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
    const preview = task.content.replace(/\s+/g, " ").slice(0, 100);
    if (!window.confirm(`Delete “${preview}”? This cannot be undone.`)) {
      return;
    }
    setError(null);
    setBusyAction(task.id);
    try {
      setApplication(await desktopApi.deleteTask(task.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }

  async function replan() {
    setError(null);
    try {
      setApplication(await desktopApi.replan());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  async function dispatchPackage(workPackage: WorkPackage) {
    if (!workspace || !currentPlan) {
      return;
    }
    const approved = window.confirm(
      `Dispatch “${workPackage.title}” to Codex?\n\nBacklogSmith will create a new managed worktree from ${currentPlan.repositoryHead.slice(0, 8)}. Codex may edit and validate only that worktree; BacklogSmith will then create exactly one local commit. Nothing will be pushed or merged automatically.`,
    );
    if (!approved) {
      return;
    }
    setError(null);
    setBusyAction(`dispatch:${workPackage.id}`);
    try {
      setApplication(await desktopApi.startDispatch(currentPlan.id, workPackage.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }

  async function cancelDispatch(dispatch: DispatchRecord) {
    if (!window.confirm("Cancel this running Codex task? Partial changes may remain.")) {
      return;
    }
    setError(null);
    setBusyAction(`cancel:${dispatch.id}`);
    try {
      setApplication(await desktopApi.cancelDispatch(dispatch.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }

  async function mergeDispatch(dispatch: DispatchRecord) {
    if (!window.confirm(
      `Merge “${dispatch.packageTitle}” into its base worktree?\n\nBacklogSmith will create a local merge commit. Nothing will be pushed.`,
    )) {
      return;
    }
    setError(null);
    setBusyAction(`merge:${dispatch.id}`);
    try {
      setApplication(await desktopApi.mergeDispatch(dispatch.id));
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
      setValidation(await desktopApi.runValidation(workspace?.project.root ?? ""));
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
          <h1>Turn rough requirements into parallel, mergeable work.</h1>
          <p className="bs-hero__summary">
            Capture an unfinished requirement block. BacklogSmith continuously recompiles the
            complete Inbox into commit-sized work packages grounded in the current repository.
          </p>
        </div>
        <div className="bs-brand-mark" aria-hidden="true">BS</div>
      </header>

      <section className="bs-project" aria-labelledby="project-heading">
        <div className="bs-project__heading">
          <div>
            <span className="bs-section-label">Project</span>
            <h2 id="project-heading">{workspace ? workspace.project.name : "Choose a Git project"}</h2>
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
              {registeredProjects.flatMap((project) => project.worktrees.map((worktree) => (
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
              ))) }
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
          <p className="bs-project__notice">No readable Git projects were found in Codex history.</p>
        ) : null}
      </section>

      {error ? <div className="bs-error" role="alert">{error}</div> : null}

      <div className="bs-workbench">
        <section className="bs-composer" aria-labelledby="capture-heading">
          <div>
            <span className="bs-section-label">Capture</span>
            <h2 id="capture-heading">Submit the requirement as you thought of it</h2>
            <p>One submission may contain several features, fixes, constraints, or unfinished ideas.</p>
          </div>
          <form onSubmit={(event) => void createTask(event)}>
            <label className="bs-field">
              <span>Task input</span>
              <textarea
                value={content}
                onChange={(event) => setContent(event.target.value)}
                placeholder="Write everything that should change. Do not split, rank, or rewrite it first…"
                maxLength={20_000}
                rows={9}
                required
                disabled={!workspace || busyAction === "create"}
              />
            </label>
            <div className="bs-composer__footer">
              <span>{content.length}/20,000</span>
              <button
                className="bs-button bs-button--primary"
                type="submit"
                disabled={!workspace || busyAction === "create" || content.trim().length === 0}
              >
                {busyAction === "create" ? "Submitting…" : "Submit and replan"}
              </button>
            </div>
          </form>
        </section>

        <section className="bs-inbox" aria-labelledby="inbox-heading" aria-live="polite">
          <div className="bs-inbox__heading">
            <div>
              <span className="bs-section-label">Inbox</span>
              <h2 id="inbox-heading">Raw requirement inputs</h2>
            </div>
            <span className="bs-count">{inboxTasks.length}</span>
          </div>

          {workspace && inboxTasks.length > 0 ? (
            <div className="bs-planning-state" data-status={planning.status}>
              <span>
                {planning.status === "scheduled" && "Plan update queued"}
                {planning.status === "running" && "Recompiling the complete Inbox…"}
                {planning.status === "failed" && `Planning failed: ${planning.error ?? "Unknown error"}`}
                {planning.status === "idle" && currentPlan && "Plan is current for this Inbox and HEAD"}
                {planning.status === "idle" && !currentPlan && "Waiting for the first plan"}
              </span>
              {planning.status === "failed" ? (
                <button type="button" onClick={() => void replan()}>Retry</button>
              ) : null}
            </div>
          ) : null}

          {!workspace ? (
            <div className="bs-empty">
              <strong>No project selected</strong>
              <p>Choose a project to start its requirement Inbox.</p>
            </div>
          ) : inboxTasks.length === 0 ? (
            <div className="bs-empty">
              <strong>The Inbox is clear</strong>
              <p>Submit the first requirement without deciding how many tasks it contains.</p>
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
              <summary>{doneTasks.length} completed inputs</summary>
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

      {currentPlan ? (
        <PlanView
          busyPackageId={busyPackageId}
          dispatches={visibleDispatches}
          onDispatch={(workPackage) => void dispatchPackage(workPackage)}
          onReplan={() => void replan()}
          plan={currentPlan}
          planning={planning}
        />
      ) : null}

      {visibleDispatches.length > 0 ? (
        <DispatchHistory
          busy={isBusy}
          dispatches={visibleDispatches}
          onCancel={(dispatch) => void cancelDispatch(dispatch)}
          onCopyThread={(dispatch) => void copyCodexTaskId(dispatch)}
          onMerge={(dispatch) => void mergeDispatch(dispatch)}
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
                disabled={isBusy || activeDispatches.length > 0 || validation?.appServer.status === "idle"}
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
