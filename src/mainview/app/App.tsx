import {
  RefreshIcon,
  SearchCodeIcon,
  Task01Icon,
} from "@hugeicons/core-free-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type ApplicationSnapshot,
  type DispatchRecord,
  isDispatchRetryable,
  type ValidationSnapshot,
  type WorkPackage,
} from "../../shared/contracts";
import { AppIcon, ConfirmationDialog, useConfirmation } from "../shared/ui";
import type { WorkspacePanelState } from "../shared";
import {
  CompletedPackages,
  DispatchDialog,
  DispatchReviewView,
  InFlightTray,
  PackagePatchComposer,
  buildCompletedPackageDispatches,
  buildPackageViewModels,
  isDispatchUnmerged,
  useDispatchActions,
  useExecutionModels,
} from "../features/dispatch";
import {
  ConsultationPanel,
  useConsultationActions,
} from "../features/consultation";
import {
  HistorySidebar,
  TaskComposer,
  type TaskPlacement,
  useInboxActions,
} from "../features/inbox";
import {
  PackageInspector,
  PlanView,
  usePlanningActions,
} from "../features/planning";
import {
  ProjectSidebar,
  deriveProjectSidebarStatus,
  type ProjectSidebarStatus,
  useProjectNavigation,
} from "../features/projects";
import {
  DiagnosticsPanel,
  useDiagnosticsActions,
} from "../features/diagnostics";
import { CommandPalette, type PaletteCommand } from "./CommandPalette";
import { useApplicationLifecycle } from "./use-application-lifecycle";

function App() {
  const [validation, setValidation] = useState<ValidationSnapshot | null>(null);
  const [application, setApplication] = useState<ApplicationSnapshot | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [workspacePanel, setWorkspacePanel] = useState<WorkspacePanelState>(null);
  const historyToggleRef = useRef<HTMLButtonElement>(null);
  const exploreToggleRef = useRef<HTMLButtonElement>(null);
  const panelReturnFocusRef = useRef<HTMLElement | null>(null);
  const {
    confirm,
    pending: pendingConfirmation,
    resolvePending: resolveConfirmation,
  } = useConfirmation();
  const [paletteOpen, setPaletteOpen] = useState(false);

  const closeWorkspacePanel = useCallback(() => {
    setWorkspacePanel(null);
    window.requestAnimationFrame(() => {
      const returnTarget = panelReturnFocusRef.current;
      if (returnTarget?.isConnected) {
        returnTarget.focus();
      }
    });
  }, []);

  useEffect(() => {
    if (!workspacePanel) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeWorkspacePanel();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [closeWorkspacePanel, workspacePanel]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const workspace = application?.workspace ?? null;
  const selectedRepositoryId = workspace?.project.repositoryId ?? null;
  const planning = application?.planning ?? {
    status: "idle" as const,
    requestedAt: null,
    error: null,
    lastResult: null,
  };
  const planningActive = planning.status === "scheduled" || planning.status === "running";
  const currentPlan = workspace?.currentPlan ?? null;
  const activeDispatches = application?.activeDispatches ?? [];
  const visibleDispatches = useMemo(() => {
    const active = application?.activeDispatches ?? [];
    return workspace
      ? [
          ...active,
          ...workspace.dispatches.filter(
            (dispatch) => !active.some((item) => item.id === dispatch.id),
          ),
        ]
      : active;
  }, [application?.activeDispatches, workspace]);
  const {
    acceptAndMergeDispatch,
    cancelDispatch,
    closeDialog: closeDispatchDialog,
    closeReview,
    confirmDispatch,
    continueDispatch,
    dialogPackage: dispatchDialogPackage,
    dispatchPackage,
    mergeDispatch,
    openCodexTask,
    openDispatchWorktree,
    requestDispatchChanges,
    resolveDispatchConflicts,
    retryDispatchRevision,
    reviewDispatch,
    selectedReviewDispatch,
    selectedReviewDispatchId,
    setDispatchCriterionVerification,
    showReview: selectReview,
  } = useDispatchActions({
    applyApplication: setApplication,
    confirm,
    currentPlan,
    historyToggleRef,
    setBusyAction,
    setError,
    visibleDispatches,
  });
  const clearWorkspaceUi = useCallback(() => {
    setWorkspacePanel(null);
    closeDispatchDialog();
  }, [closeDispatchDialog]);
  const {
    chooseProjectDirectory,
    discovering,
    discoveryError,
    openProject,
    refreshProjects,
    selectWorktree,
  } = useProjectNavigation({
    applyApplication: setApplication,
    clearWorkspaceUi,
    setBusyAction,
    setError,
  });
  useApplicationLifecycle({
    refreshProjects,
    setApplication,
    setError,
    setValidation,
  });
  const {
    error: executionModelsError,
    loading: executionModelsLoading,
    models: executionModels,
    reload: reloadExecutionModels,
  } = useExecutionModels();
  const { createTask, deleteTask, setTaskStatus, updateTask } = useInboxActions({
    applyApplication: setApplication,
    selectedRepositoryId,
    setBusyAction,
    setError,
  });
  const { replan, updatePlanItem } = usePlanningActions({
    applyApplication: setApplication,
    setBusyAction,
    setError,
  });
  const { runValidation, stopAppServer } = useDiagnosticsActions({
    projectPath: workspace?.project.root ?? "",
    setBusyAction,
    setError,
    setValidation,
  });
  const packageRows = useMemo(
    () => currentPlan ? buildPackageViewModels(currentPlan, visibleDispatches) : [],
    [currentPlan, visibleDispatches],
  );
  const plannedPackageRows = useMemo(
    () => packageRows.filter(({ dispatch }) => isDispatchUnmerged(dispatch)),
    [packageRows],
  );
  const completedDispatches = useMemo(
    () => buildCompletedPackageDispatches(
      visibleDispatches,
      workspace?.project.worktreeId ?? null,
    ),
    [visibleDispatches, workspace?.project.worktreeId],
  );
  const inspectedPackageRow = workspacePanel?.kind === "package" &&
      workspacePanel.repositoryId === currentPlan?.repositoryId
    ? packageRows.find(
        ({ workPackage }) => workPackage.logicalId === workspacePanel.logicalId,
      ) ?? null
    : null;
  const selectedProjectStatus = useMemo<ProjectSidebarStatus | null>(
    () => deriveProjectSidebarStatus({
      hasPlan: currentPlan !== null,
      packageRows,
      planningStatus: planning.status,
      worktreeDirty: workspace?.project.dirty ?? null,
    }),
    [currentPlan, packageRows, planning.status, workspace?.project.dirty],
  );
  const historyOpen = workspacePanel?.kind === "history";
  const projectConsultationOpen = workspacePanel?.kind === "consultation" &&
    workspacePanel.dispatchId === null;
  const activeReviewCount = application?.activeReviewCount ?? 0;
  const activeConsultationCount = application?.activeConsultationCount ?? 0;
  const projectConsultations = useMemo(
    () => workspace?.consultations.filter(
      (consultation) =>
        consultation.scope.kind === "project" &&
        consultation.worktreeId === workspace.project.worktreeId,
    ) ?? [],
    [workspace],
  );
  const consultationConversations = useMemo(() => {
    if (workspacePanel?.kind !== "consultation") {
      return [];
    }
    return workspacePanel.dispatchId
      ? workspace?.consultations.filter(
          (consultation) =>
            consultation.scope.kind === "package" &&
            consultation.scope.dispatchId === workspacePanel.dispatchId,
        ) ?? []
      : projectConsultations;
  }, [projectConsultations, workspace?.consultations, workspacePanel]);
  const selectedConsultation = useMemo(
    () => workspacePanel?.kind === "consultation" && workspacePanel.consultationId
      ? consultationConversations.find(
          (consultation) => consultation.id === workspacePanel.consultationId,
        ) ?? null
      : null,
    [consultationConversations, workspacePanel],
  );
  const { cancelConsultation, submitConsultation } = useConsultationActions({
    applyApplication: setApplication,
    selectedConsultation,
    setBusyAction,
    setError,
    setWorkspacePanel,
    workspacePanel,
  });
  const consultationPackageDispatch = workspacePanel?.kind === "consultation" &&
      workspacePanel.dispatchId
    ? visibleDispatches.find((dispatch) => dispatch.id === workspacePanel.dispatchId) ?? null
    : null;
  const consultationWorktree = selectedConsultation
    ? workspace?.worktrees.find(
        (worktree) => worktree.id === selectedConsultation.worktreeId,
      ) ?? null
    : workspace?.project ?? null;
  const consultationStale = selectedConsultation !== null && (
    consultationWorktree === null ||
    consultationWorktree.head !== selectedConsultation.repositoryHead ||
    consultationWorktree.dirty !== selectedConsultation.repositoryDirty
  );
  const isBusy = busyAction !== null;
  const projectNavigationBusy = busyAction === "load" || busyAction === "select-worktree";
  const sidebarInteractionLocked = isBusy && !projectNavigationBusy;
  const busyPackageId = busyAction?.startsWith("dispatch:")
    ? busyAction.slice("dispatch:".length)
    : null;
  const busyPlanItemId = busyAction?.startsWith("plan-item:")
    ? busyAction.slice("plan-item:".length)
    : null;
  const busyTaskId = busyAction?.startsWith("task-")
    ? busyAction.slice(busyAction.indexOf(":") + 1)
    : null;
  const busyOpenDispatchId = busyAction?.startsWith("open-codex:")
    ? busyAction.slice("open-codex:".length)
    : null;
  const busyRevisionDispatchId = busyAction?.startsWith("request-changes:")
    ? busyAction.slice("request-changes:".length)
    : busyAction?.startsWith("continue-dispatch:")
      ? busyAction.slice("continue-dispatch:".length)
      : null;
  const showIntegrationStatus = busyAction === "validation" ||
    validation?.overall === "running" ||
    validation?.overall === "warn" ||
    validation?.overall === "fail";
  const taskComposerVisible = selectedReviewDispatchId === null &&
    (workspacePanel === null || historyOpen || projectConsultationOpen);

  useEffect(() => {
    if (workspacePanel?.kind === "package" && !inspectedPackageRow) {
      setWorkspacePanel(null);
    }
  }, [inspectedPackageRow, workspacePanel]);

  useEffect(() => {
    if (
      workspacePanel?.kind === "consultation" &&
      workspacePanel.dispatchId &&
      !consultationPackageDispatch
    ) {
      setWorkspacePanel(null);
    }
  }, [consultationPackageDispatch, workspacePanel]);

  const showReview = useCallback((dispatch: DispatchRecord) => {
    selectReview(dispatch);
    setWorkspacePanel(null);
  }, [selectReview]);

  const inspectPackage = useCallback((workPackage: WorkPackage) => {
    if (!selectedRepositoryId) {
      return;
    }
    if (selectedReviewDispatchId !== null) {
      closeReview();
    }
    panelReturnFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    setWorkspacePanel((current) =>
      current?.kind === "package" &&
        current.repositoryId === selectedRepositoryId &&
        current.logicalId === workPackage.logicalId
        ? null
        : {
            kind: "package",
            logicalId: workPackage.logicalId,
            repositoryId: selectedRepositoryId,
          }
    );
  }, [closeReview, selectedRepositoryId, selectedReviewDispatchId]);

  const openExplore = useCallback(() => {
    if (!workspace) {
      return;
    }
    panelReturnFocusRef.current = exploreToggleRef.current;
    if (
      workspacePanel?.kind === "consultation" &&
      workspacePanel.dispatchId === null
    ) {
      closeWorkspacePanel();
      return;
    }
    setWorkspacePanel({
      kind: "consultation",
      consultationId: projectConsultations[0]?.id ?? null,
      dispatchId: null,
    });
  }, [closeWorkspacePanel, projectConsultations, workspace, workspacePanel]);

  const discussDispatch = useCallback((dispatch: DispatchRecord) => {
    panelReturnFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const existing = workspace?.consultations.find(
      (consultation) =>
        consultation.scope.kind === "package" &&
        consultation.scope.dispatchId === dispatch.id,
    );
    setWorkspacePanel({
      kind: "consultation",
      consultationId: existing?.id ?? null,
      dispatchId: dispatch.id,
    });
  }, [workspace?.consultations]);

  const taskPlacements = useMemo(() => {
    const map = new Map<string, TaskPlacement[]>();
    if (!currentPlan) {
      return map;
    }
    currentPlan.packages.forEach((workPackage, index) => {
      for (const taskId of workPackage.sourceTaskIds) {
        const list = map.get(taskId) ?? [];
        list.push({ index, title: workPackage.title });
        map.set(taskId, list);
      }
    });
    return map;
  }, [currentPlan]);

  const lockedTaskIds = useMemo(() => {
    const locked = new Set<string>();
    if (!currentPlan) {
      return locked;
    }
    const lockedPackages = new Set(
      visibleDispatches
        .filter(
          (dispatch) =>
            dispatch.mergedAt === null && !isDispatchRetryable(dispatch),
        )
        .map((dispatch) => dispatch.packageLogicalId),
    );
    for (const workPackage of currentPlan.packages) {
      if (lockedPackages.has(workPackage.logicalId)) {
        for (const taskId of workPackage.sourceTaskIds) {
          locked.add(taskId);
        }
      }
    }
    return locked;
  }, [currentPlan, visibleDispatches]);

  const paletteCommands = useMemo<PaletteCommand[]>(() => {
    if (!workspace) {
      return [];
    }
    const commands: PaletteCommand[] = [
      { id: "replan", group: "Plan", title: "Replan inbox", run: () => void replan() },
      {
        id: "explore",
        group: "Plan",
        title: "Explore repository with Codex",
        run: openExplore,
      },
      {
        id: "history",
        group: "Plan",
        title: "Open workspace history",
        run: () => setWorkspacePanel({ kind: "history" }),
      },
    ];
    const baseDirty = currentPlan?.repositoryDirty ?? false;
    for (const row of plannedPackageRows) {
      const hint = `${String(row.index + 1).padStart(2, "0")} · ${row.workPackage.title}`;
      const dispatch = row.dispatch;
      const active = dispatch?.status === "starting" ||
        dispatch?.status === "running" ||
        dispatch?.status === "cancelling";
      commands.push({
        id: `inspect:${row.workPackage.logicalId}`,
        group: "Packages",
        title: `Inspect ${row.workPackage.title}`,
        hint,
        run: () => inspectPackage(row.workPackage),
      });
      if (!dispatch && row.dependenciesReady && !baseDirty) {
        commands.push({
          id: `dispatch:${row.workPackage.logicalId}`,
          group: "Packages",
          title: `Dispatch ${row.workPackage.title}`,
          hint,
          run: () => dispatchPackage(row.workPackage),
        });
      }
      if (dispatch?.threadId && !active) {
        commands.push({
          id: `review:${row.workPackage.logicalId}`,
          group: "Packages",
          title: `Review ${row.workPackage.title}`,
          hint,
          run: () => showReview(dispatch),
        });
      }
      if (dispatch?.mergeStatus === "ready" && !baseDirty) {
        commands.push({
          id: `merge:${row.workPackage.logicalId}`,
          group: "Packages",
          title: `Merge ${row.workPackage.title}`,
          hint,
          run: () => void mergeDispatch(dispatch),
        });
      }
    }
    return commands;
  }, [
    currentPlan,
    dispatchPackage,
    inspectPackage,
    mergeDispatch,
    openExplore,
    plannedPackageRows,
    replan,
    showReview,
    workspace,
  ]);

  return (
    <div className="bs-app">
      <ProjectSidebar
        currentProjectStatus={selectedProjectStatus}
        discoveredProjects={application?.discoveredProjects}
        discovering={discovering}
        discoveryError={discoveryError ??
          application?.projectCatalog.issues.map((issue) => issue.message).join("\n") ??
          null}
        interactionLocked={sidebarInteractionLocked}
        onChooseProjectDirectory={chooseProjectDirectory}
        onOpenProject={openProject}
        onRefreshProjects={refreshProjects}
        onSelectWorktree={selectWorktree}
        projects={application?.projects}
        selectedRepositoryId={application?.selectedRepositoryId ?? null}
        selectedWorktreeId={application?.selectedWorktreeId ?? null}
      />

      <main className="bs-main">
        <header className="bs-topbar electrobun-webkit-app-region-drag">
          <div className="bs-topbar__project">
            <div className="bs-topbar__identity">
              <strong>{workspace?.project.name ?? "No project selected"}</strong>
              {workspace ? (
                <>
                  <span className="bs-topbar__branch">{workspace.project.branch}</span>
                  <span className="bs-topbar__revision">{workspace.project.head.slice(0, 8)}</span>
                </>
              ) : null}
            </div>
            <div className="bs-topbar__location">
              <span title={workspace?.project.root}>
                {workspace?.project.root ?? "Choose a project from the sidebar"}
              </span>
              {selectedReviewDispatch ? (
                <span
                  className="bs-topbar__worktree"
                  title={`${selectedReviewDispatch.worktreePath}\n${selectedReviewDispatch.branch}`}
                >
                  Worktree · {selectedReviewDispatch.packageTitle}
                </span>
              ) : null}
            </div>
          </div>
          <div className="bs-topbar__status electrobun-webkit-app-region-no-drag">
            {workspace?.project.dirty ? (
              <span
                data-status="warn"
                title="Commit or stash base worktree changes before dispatch"
              >
                Base worktree dirty
              </span>
            ) : null}
            {planning.status === "failed" ? (
              <span data-status="fail">Plan failed</span>
            ) : null}
            <button
              ref={exploreToggleRef}
              className="bs-history-toggle bs-consultation-toggle"
              data-active={
                workspacePanel?.kind === "consultation" &&
                workspacePanel.dispatchId === null
              }
              type="button"
              aria-label="Explore current repository with Codex (code read-only)"
              aria-controls="consultation-panel"
              aria-expanded={
                workspacePanel?.kind === "consultation" &&
                workspacePanel.dispatchId === null
              }
              title="Explore current repository with Codex · Code read-only"
              disabled={!workspace || projectNavigationBusy}
              onClick={openExplore}
            >
              <AppIcon icon={SearchCodeIcon} />
              <span>{projectConsultations.length}</span>
            </button>
            <button
              ref={historyToggleRef}
              className="bs-history-toggle"
              data-active={historyOpen}
              type="button"
              aria-label="Open workspace history"
              aria-controls="history-sidebar"
              aria-expanded={historyOpen}
              title="Workspace history"
              onClick={() => {
                panelReturnFocusRef.current = historyToggleRef.current;
                if (historyOpen) {
                  closeWorkspacePanel();
                } else {
                  setWorkspacePanel({ kind: "history" });
                }
              }}
            >
              <AppIcon icon={Task01Icon} />
              <span>{workspace?.tasks.length ?? 0}</span>
            </button>
            <DiagnosticsPanel
              activeConsultationCount={activeConsultationCount}
              activeDispatchCount={activeDispatches.length}
              activeReviewCount={activeReviewCount}
              busy={isBusy}
              busyAction={busyAction}
              onRun={runValidation}
              onStop={stopAppServer}
              planningActive={planningActive}
              show={showIntegrationStatus}
              validation={validation}
            />
          </div>
        </header>

        <div className="bs-main__workspace" inert={projectNavigationBusy}>
          <div
            className="bs-main__content"
            data-review={selectedReviewDispatch !== null}
          >
            {error ? <div className="bs-error" role="alert">{error}</div> : null}

            <div className="bs-main__panes">
            <section className="bs-dashboard" aria-labelledby="dashboard-heading">
                <h1 className="bs-visually-hidden" id="dashboard-heading">Dashboard</h1>
                <InFlightTray
                  busy={isBusy && !projectNavigationBusy}
                  dispatches={activeDispatches}
                  onCancel={cancelDispatch}
                  onInspect={(dispatch) => {
                    const workPackage = currentPlan?.packages.find(
                      (pkg) => pkg.logicalId === dispatch.packageLogicalId,
                    );
                    if (workPackage) {
                      inspectPackage(workPackage);
                    } else {
                      showReview(dispatch);
                    }
                  }}
                />
                {!currentPlan && workspace && planningActive ? (
                  <div className="bs-plan-loading" role="status" aria-live="polite">
                    <span className="bs-spinner" aria-hidden="true" />
                    <strong>
                      {planning.status === "scheduled"
                        ? "Planning queued"
                        : "Organizing tasks into packages"}
                    </strong>
                    <p>
                      BacklogSmith is reconciling every open input with the current repository.
                    </p>
                  </div>
                ) : currentPlan ? (
                  <PlanView
                    busy={isBusy && !projectNavigationBusy}
                    busyOpenDispatchId={busyOpenDispatchId}
                    busyPackageId={busyPackageId}
                    busyRevisionDispatchId={busyRevisionDispatchId}
                    inspectedPackageLogicalId={
                      workspacePanel?.kind === "package"
                        ? workspacePanel.logicalId
                        : null
                    }
                    onCancel={cancelDispatch}
                    onContinue={continueDispatch}
                    onDispatch={dispatchPackage}
                    onInspect={inspectPackage}
                    onMerge={mergeDispatch}
                    onOpenCodex={openCodexTask}
                    onOpenWorktree={openDispatchWorktree}
                    onReplan={replan}
                    onRetryRevision={retryDispatchRevision}
                    onReview={showReview}
                    packageRows={plannedPackageRows}
                    plan={currentPlan}
                    planning={planning}
                  />
                ) : workspace && planning.status === "failed" ? (
                  <div className="bs-empty bs-empty--dashboard bs-empty--error" role="alert">
                    <strong>Planning failed</strong>
                    <p>{planning.error ?? "The first plan could not be created."}</p>
                    <button
                      className="bs-button bs-button--secondary"
                      type="button"
                      onClick={() => void replan()}
                    >
                      <AppIcon icon={RefreshIcon} />
                      Retry planning
                    </button>
                  </div>
                ) : (
                  <div className="bs-empty bs-empty--dashboard">
                    <strong>{workspace ? "No plan yet" : "Select a project"}</strong>
                    <p>
                      {workspace
                        ? "Add raw task input below. BacklogSmith will compile it into executable packages."
                        : "Choose a project from the sidebar to load its task plan."}
                    </p>
                  </div>
                )}
                <CompletedPackages
                  busy={isBusy && !projectNavigationBusy}
                  busyOpenDispatchId={busyOpenDispatchId}
                  dispatches={completedDispatches}
                  onOpenCodex={openCodexTask}
                  onOpenWorktree={openDispatchWorktree}
                  onReview={showReview}
                />
              </section>

            {selectedReviewDispatch ? (
              <div className="bs-review-column">
                <DispatchReviewView
                  busyAction={busyAction}
                  dispatch={selectedReviewDispatch}
                  key={selectedReviewDispatch.id}
                  onAccept={acceptAndMergeDispatch}
                  onBack={closeReview}
                  onContinue={continueDispatch}
                  onDiscuss={discussDispatch}
                  onMerge={mergeDispatch}
                  onOpenThread={openCodexTask}
                  onOpenWorktree={openDispatchWorktree}
                  onReviewAgain={reviewDispatch}
                  onResolveConflicts={resolveDispatchConflicts}
                  onRetryRevision={retryDispatchRevision}
                  onSetCriterionVerification={setDispatchCriterionVerification}
                />
              </div>
            ) : null}
            </div>
          </div>

          {workspacePanel?.kind === "history" ? (
            <HistorySidebar
              busyTaskId={busyTaskId}
              lockedTaskIds={lockedTaskIds}
              onClose={closeWorkspacePanel}
              onDelete={deleteTask}
              onSetStatus={setTaskStatus}
              onUpdate={updateTask}
              placements={taskPlacements}
              tasks={workspace?.tasks ?? []}
            />
          ) : workspacePanel?.kind === "consultation" ? (
            <ConsultationPanel
              busy={isBusy}
              consultation={selectedConsultation}
              conversations={consultationConversations}
              packageTitle={consultationPackageDispatch?.packageTitle ?? null}
              stale={consultationStale}
              onAddTask={createTask}
              onCancel={cancelConsultation}
              onClose={closeWorkspacePanel}
              onNew={() => {
                setWorkspacePanel((current) =>
                  current?.kind === "consultation"
                    ? { ...current, consultationId: null }
                    : current
                );
              }}
              onSelect={(consultationId) => {
                setWorkspacePanel((current) =>
                  current?.kind === "consultation"
                    ? { ...current, consultationId }
                    : current
                );
              }}
              onSubmit={submitConsultation}
            />
          ) : workspacePanel?.kind === "package" &&
            inspectedPackageRow &&
            currentPlan ? (
              <PackageInspector
                key={inspectedPackageRow.workPackage.logicalId}
                busyTaskId={busyPlanItemId}
                onClose={closeWorkspacePanel}
                onUpdateTask={updatePlanItem}
                packageRow={inspectedPackageRow}
                plan={currentPlan}
                planningActive={planningActive}
              />
            ) : null}
        </div>

        {selectedReviewDispatch ? (
          <PackagePatchComposer
            key={selectedReviewDispatch.id}
            busyAction={busyAction}
            dispatch={selectedReviewDispatch}
            onRequestChanges={requestDispatchChanges}
          />
        ) : null}

        <TaskComposer
          busy={busyAction === "create"}
          enabled={taskComposerVisible && workspace !== null && !projectNavigationBusy}
          onSubmit={createTask}
          visible={taskComposerVisible}
        />
      </main>

      {dispatchDialogPackage ? (
        <DispatchDialog
          busy={busyPackageId === dispatchDialogPackage.id}
          error={executionModelsError}
          key={dispatchDialogPackage.logicalId}
          loading={executionModelsLoading}
          models={executionModels}
          onClose={closeDispatchDialog}
          onConfirm={confirmDispatch}
          onReload={reloadExecutionModels}
          workPackage={dispatchDialogPackage}
        />
      ) : null}

      <ConfirmationDialog
        onResolve={resolveConfirmation}
        pending={pendingConfirmation}
      />

      <CommandPalette
        commands={paletteCommands}
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
      />
    </div>
  );
}

export default App;
