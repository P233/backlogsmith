import {
  CheckListIcon,
  RefreshIcon,
  SearchCodeIcon,
  StopCircleIcon,
  Task01Icon,
} from "@hugeicons/core-free-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ApplicationSnapshot,
  ConfirmationRequest,
  ConsultationRecord,
  DispatchRecord,
  TaskItem,
  ValidationCheck,
  ValidationSnapshot,
  WorkPackage,
} from "../shared/rpc";
import { desktopApi } from "./desktop";
import { AppIcon } from "./AppIcon";
import { ConsultationPanel } from "./ConsultationPanel";
import { DispatchReviewView } from "./DispatchReviewView";
import { HistorySidebar } from "./HistorySidebar";
import { PackagePatchComposer } from "./PackagePatchComposer";
import { PackageInspector } from "./PackageInspector";
import { buildPackageViewModels } from "./package-view-model";
import { PlanView } from "./PlanView";
import {
  ProjectSidebar,
  type ProjectSidebarStatus,
} from "./ProjectSidebar";
import { TaskComposer } from "./TaskComposer";

const statusLabels = {
  idle: "Idle",
  running: "Running",
  pass: "Passed",
  warn: "Warning",
  fail: "Failed",
} as const;

type WorkspacePanelState =
  | { kind: "history" }
  | { kind: "package"; logicalId: string; repositoryId: string }
  | {
      kind: "consultation";
      consultationId: string | null;
      dispatchId: string | null;
    }
  | null;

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

function App() {
  const [validation, setValidation] = useState<ValidationSnapshot | null>(null);
  const [application, setApplication] = useState<ApplicationSnapshot | null>(null);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [workspacePanel, setWorkspacePanel] = useState<WorkspacePanelState>(null);
  const [selectedReviewDispatchId, setSelectedReviewDispatchId] = useState<string | null>(null);
  const historyToggleRef = useRef<HTMLButtonElement>(null);
  const exploreToggleRef = useRef<HTMLButtonElement>(null);
  const initialRequestStartedRef = useRef(false);
  const panelReturnFocusRef = useRef<HTMLElement | null>(null);
  const projectNavigationInFlightRef = useRef(false);
  const reviewReturnFocusRef = useRef<HTMLElement | null>(null);

  const closeWorkspacePanel = useCallback(() => {
    setWorkspacePanel(null);
    window.requestAnimationFrame(() => {
      const returnTarget = panelReturnFocusRef.current;
      if (returnTarget?.isConnected) {
        returnTarget.focus();
      }
    });
  }, []);

  const refreshProjects = useCallback(async () => {
    if (projectNavigationInFlightRef.current) {
      return;
    }
    setDiscoveryError(null);
    setDiscovering(true);
    try {
      setApplication(await desktopApi.refreshProjects());
    } catch (cause) {
      setDiscoveryError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setDiscovering(false);
    }
  }, []);

  const runProjectNavigation = useCallback(async (
    action: "load" | "select-worktree",
    request: () => Promise<ApplicationSnapshot>,
  ) => {
    if (projectNavigationInFlightRef.current) {
      return;
    }
    projectNavigationInFlightRef.current = true;
    setWorkspacePanel(null);
    setError(null);
    setBusyAction(action);
    try {
      setApplication(await request());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      projectNavigationInFlightRef.current = false;
      setBusyAction(null);
    }
  }, []);

  const openProject = useCallback(async (path: string) => {
    await runProjectNavigation("load", () => desktopApi.openProject(path));
  }, [runProjectNavigation]);

  const chooseProjectDirectory = useCallback(async () => {
    if (projectNavigationInFlightRef.current) {
      return;
    }
    setError(null);
    try {
      const result = await desktopApi.chooseProjectDirectory();
      if (result.path) {
        await openProject(result.path);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [openProject]);

  const selectWorktree = useCallback(async (worktreeId: string) => {
    await runProjectNavigation(
      "select-worktree",
      () => desktopApi.selectWorktree(worktreeId),
    );
  }, [runProjectNavigation]);

  useEffect(() => {
    const unsubscribeValidation = desktopApi.subscribeValidation(setValidation);
    const unsubscribeApplication = desktopApi.subscribeApplication(setApplication);
    if (!initialRequestStartedRef.current) {
      initialRequestStartedRef.current = true;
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
    }
    return () => {
      unsubscribeValidation();
      unsubscribeApplication();
    };
  }, [refreshProjects]);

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

  const validationChecks = useMemo(
    () => validation
      ? [validation.database, validation.project, validation.codexCli, validation.appServer]
      : [],
    [validation],
  );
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
  const packageRows = useMemo(
    () => currentPlan ? buildPackageViewModels(currentPlan, visibleDispatches) : [],
    [currentPlan, visibleDispatches],
  );
  const inspectedPackageRow = workspacePanel?.kind === "package" &&
      workspacePanel.repositoryId === currentPlan?.repositoryId
    ? packageRows.find(
        ({ workPackage }) => workPackage.logicalId === workspacePanel.logicalId,
      ) ?? null
    : null;
  const selectedReviewDispatch = useMemo(
    () => visibleDispatches.find((dispatch) => dispatch.id === selectedReviewDispatchId) ?? null,
    [selectedReviewDispatchId, visibleDispatches],
  );
  const selectedProjectStatus = useMemo<ProjectSidebarStatus | null>(() => {
    if (!workspace) {
      return null;
    }
    if (planning.status === "failed") {
      return { label: "Planning failed", tone: "error" };
    }
    if (planningActive) {
      return { label: "Planning", tone: "active" };
    }
    const activePackage = packageRows.find(
      ({ displayState }) => displayState.tone === "running",
    );
    if (activePackage) {
      return {
        label: activePackage.displayState.label === "Reviewing"
          ? "Reviewing"
          : "Implementing",
        tone: "active",
      };
    }
    if (packageRows.some(({ displayState }) => displayState.tone === "fail")) {
      return { label: "Package needs attention", tone: "error" };
    }
    if (workspace.project.dirty) {
      return { label: "Worktree has changes", tone: "warning" };
    }
    if (packageRows.some(({ dispatch }) => dispatch?.mergeStatus === "ready")) {
      return { label: "Ready to merge", tone: "ready" };
    }
    return currentPlan
      ? { label: "Plan ready", tone: "ready" }
      : { label: "Ready for tasks", tone: "ready" };
  }, [currentPlan, packageRows, planning.status, planningActive, workspace]);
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
  const busyOpenDispatchId = busyAction?.startsWith("open-codex:")
    ? busyAction.slice("open-codex:".length)
    : null;
  const showIntegrationStatus = busyAction === "validation" ||
    validation?.overall === "running" ||
    validation?.overall === "warn" ||
    validation?.overall === "fail";
  const taskComposerVisible = selectedReviewDispatchId === null &&
    (workspacePanel === null || historyOpen || projectConsultationOpen);

  useEffect(() => {
    if (selectedReviewDispatchId && !selectedReviewDispatch) {
      setSelectedReviewDispatchId(null);
    }
  }, [selectedReviewDispatch, selectedReviewDispatchId]);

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

  const createTask = useCallback(async (content: string): Promise<boolean> => {
    if (!selectedRepositoryId) {
      setError("Open a repository before adding requirements");
      return false;
    }
    setError(null);
    setBusyAction("create");
    try {
      setApplication(await desktopApi.createTask(content));
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      setBusyAction(null);
    }
  }, [selectedRepositoryId]);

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
    if (!(await requestConfirmation({
      action: "delete-task",
      subject: preview,
    }))) {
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

  const replan = useCallback(async () => {
    setError(null);
    try {
      setApplication(await desktopApi.replan());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);

  const updatePlanItem = useCallback(async (input: {
    acceptanceCriteria: string[];
    packageLogicalId: string;
    planId: string;
    planItemId: string;
    prompt: string;
  }): Promise<boolean> => {
    setError(null);
    setBusyAction(`plan-item:${input.planItemId}`);
    try {
      setApplication(await desktopApi.updatePlanItem(input));
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      setBusyAction(null);
    }
  }, []);

  const requestConfirmation = useCallback(async (request: ConfirmationRequest) => {
    setError(null);
    try {
      return (await desktopApi.confirmAction(request)).confirmed;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    }
  }, []);

  const dispatchPackage = useCallback(async (workPackage: WorkPackage) => {
    if (!currentPlan) {
      return;
    }
    const approved = await requestConfirmation({
      action: "dispatch-package",
      subject: workPackage.title,
      repositoryHead: currentPlan.repositoryHead,
    });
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
  }, [currentPlan, requestConfirmation]);

  async function cancelDispatch(dispatch: DispatchRecord) {
    if (!(await requestConfirmation({
      action: "cancel-dispatch",
      subject: dispatch.packageTitle,
    }))) {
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

  const mergeDispatch = useCallback(async (dispatch: DispatchRecord) => {
    if (!(await requestConfirmation({
      action: "merge-dispatch",
      subject: dispatch.packageTitle,
    }))) {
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
  }, [requestConfirmation]);

  const openCodexTask = useCallback(async (dispatch: DispatchRecord) => {
    setError(null);
    setBusyAction(`open-codex:${dispatch.id}`);
    try {
      const result = await desktopApi.openCodexTask(dispatch.id);
      if (!result.opened) {
        throw new Error("Codex could not open this thread");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }, []);

  const openDispatchWorktree = useCallback(async (dispatch: DispatchRecord) => {
    setError(null);
    try {
      const result = await desktopApi.openDispatchWorktree(dispatch.id);
      if (!result.opened) {
        throw new Error("The package worktree could not be opened");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);

  const showReview = useCallback((dispatch: DispatchRecord) => {
    reviewReturnFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    setWorkspacePanel(null);
    setSelectedReviewDispatchId(dispatch.id);
  }, []);

  const inspectPackage = useCallback((workPackage: WorkPackage) => {
    if (!selectedRepositoryId) {
      return;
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
  }, [selectedRepositoryId]);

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

  const submitConsultation = useCallback(async (question: string): Promise<boolean> => {
    if (workspacePanel?.kind !== "consultation") {
      return false;
    }
    setError(null);
    setBusyAction(`consultation:${selectedConsultation?.id ?? workspacePanel.dispatchId ?? "new"}`);
    try {
      const snapshot = selectedConsultation
        ? await desktopApi.continueConsultation(selectedConsultation.id, question)
        : await desktopApi.startConsultation(
            question,
            workspacePanel.dispatchId ?? undefined,
          );
      setApplication(snapshot);
      const conversations = snapshot.workspace?.consultations.filter(
        (consultation) => workspacePanel.dispatchId
          ? consultation.scope.kind === "package" &&
            consultation.scope.dispatchId === workspacePanel.dispatchId
          : consultation.scope.kind === "project" &&
            consultation.worktreeId === snapshot.workspace?.project.worktreeId
      ) ?? [];
      setWorkspacePanel((current) =>
        current?.kind === "consultation"
          ? {
              ...current,
              consultationId: conversations[0]?.id ?? current.consultationId,
            }
          : current
      );
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      setBusyAction(null);
    }
  }, [selectedConsultation, workspacePanel]);

  const cancelConsultation = useCallback(async (
    consultation: ConsultationRecord,
  ): Promise<void> => {
    setError(null);
    setBusyAction(`cancel-consultation:${consultation.id}`);
    try {
      setApplication(await desktopApi.cancelConsultation(consultation.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }, []);

  const closeReview = useCallback(() => {
    setSelectedReviewDispatchId(null);
    window.requestAnimationFrame(() => {
      const returnTarget = reviewReturnFocusRef.current;
      if (returnTarget?.isConnected) {
        returnTarget.focus();
      } else {
        historyToggleRef.current?.focus();
      }
    });
  }, []);

  const reviewDispatch = useCallback(async (dispatch: DispatchRecord) => {
    setError(null);
    setBusyAction(`review:${dispatch.id}`);
    setSelectedReviewDispatchId(dispatch.id);
    try {
      setApplication(await desktopApi.reviewDispatch(dispatch.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }, []);

  const acceptDispatchReview = useCallback(async (dispatch: DispatchRecord) => {
    const hasGaps = dispatch.review?.recommendation !== "approve";
    const approved = await requestConfirmation({
      action: "accept-review",
      subject: dispatch.packageTitle,
      unresolvedGaps: hasGaps,
    });
    if (!approved) {
      return;
    }
    setError(null);
    setBusyAction(`accept-review:${dispatch.id}`);
    try {
      setApplication(await desktopApi.acceptDispatchReview(dispatch.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  }, [requestConfirmation]);

  const requestDispatchChanges = useCallback(async (
    dispatch: DispatchRecord,
    content: string,
  ): Promise<boolean> => {
    setError(null);
    setBusyAction(`request-changes:${dispatch.id}`);
    try {
      setApplication(await desktopApi.requestDispatchChanges(dispatch.id, content));
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      setBusyAction(null);
    }
  }, []);

  const setDispatchCriterionVerification = useCallback(async (
    dispatch: DispatchRecord,
    criterionId: string,
    verdict: "passed" | "failed" | null,
    evidence: string,
  ): Promise<boolean> => {
    setError(null);
    setBusyAction(`verify-criterion:${dispatch.id}:${criterionId}`);
    try {
      setApplication(await desktopApi.setDispatchCriterionVerification(
        dispatch.id,
        criterionId,
        verdict,
        evidence,
      ));
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      setBusyAction(null);
    }
  }, []);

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
    <div className="bs-app">
      <ProjectSidebar
        currentProjectStatus={selectedProjectStatus}
        discoveredProjects={application?.discoveredProjects}
        discovering={discovering}
        discoveryError={discoveryError}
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
            {showIntegrationStatus ? (
              <details className="bs-status-panel">
                <summary aria-label="Integration status">
                  <i data-status={validation?.overall ?? "idle"} aria-hidden="true" />
                  {statusLabels[validation?.overall ?? "idle"]}
                </summary>
                <div className="bs-status-panel__body">
                  <div className="bs-diagnostics__actions">
                    <p>SQLite, Git, Codex CLI, and App Server</p>
                    <div>
                      <button
                        className="bs-button bs-button--secondary"
                        type="button"
                        disabled={isBusy}
                        onClick={() => void runValidation()}
                      >
                        <AppIcon icon={CheckListIcon} />
                        {busyAction === "validation" ? "Checking…" : "Run checks"}
                      </button>
                      <button
                        className="bs-button bs-button--ghost"
                        type="button"
                        disabled={
                          isBusy ||
                          activeDispatches.length > 0 ||
                          activeReviewCount > 0 ||
                          activeConsultationCount > 0 ||
                          validation?.appServer.status === "idle"
                        }
                        onClick={() => void stopAppServer()}
                      >
                        <AppIcon icon={StopCircleIcon} />
                        Stop App Server
                      </button>
                    </div>
                  </div>
                  <div className="bs-check-grid">
                    {validationChecks.map((check) => <CheckCard check={check} key={check.title} />)}
                  </div>
                </div>
              </details>
            ) : null}
          </div>
        </header>

        <div className="bs-main__workspace" inert={projectNavigationBusy}>
          <div className="bs-main__content">
            {error ? <div className="bs-error" role="alert">{error}</div> : null}

            {selectedReviewDispatch ? (
              <DispatchReviewView
                busyAction={busyAction}
                dispatch={selectedReviewDispatch}
                key={selectedReviewDispatch.id}
                onAccept={acceptDispatchReview}
                onBack={closeReview}
                onDiscuss={discussDispatch}
                onMerge={mergeDispatch}
                onOpenThread={openCodexTask}
                onReviewAgain={reviewDispatch}
                onSetCriterionVerification={setDispatchCriterionVerification}
              />
            ) : (
              <section className="bs-dashboard" aria-labelledby="dashboard-heading">
                <h1 className="bs-visually-hidden" id="dashboard-heading">Dashboard</h1>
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
                    inspectedPackageLogicalId={
                      workspacePanel?.kind === "package"
                        ? workspacePanel.logicalId
                        : null
                    }
                    onCancel={cancelDispatch}
                    onDispatch={dispatchPackage}
                    onInspect={inspectPackage}
                    onMerge={mergeDispatch}
                    onOpenCodex={openCodexTask}
                    onOpenWorktree={openDispatchWorktree}
                    onReplan={replan}
                    onReview={showReview}
                    packageRows={packageRows}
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
              </section>
            )}
          </div>

          {workspacePanel?.kind === "history" ? (
            <HistorySidebar
              busy={isBusy}
              onClose={closeWorkspacePanel}
              onDeleteTask={(task) => void deleteTask(task)}
              onToggleTask={(task) => void toggleTask(task)}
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
    </div>
  );
}

export default App;
