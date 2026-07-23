import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type {
  ConfirmationRequest,
  DispatchRecord,
  PlanRecord,
  WorkPackage,
} from "../../../shared/contracts";
import { desktopApi } from "../../rpc";
import {
  errorMessage,
  type ApplicationActionSink,
} from "../../shared";

interface DispatchActionsOptions extends ApplicationActionSink {
  confirm: (request: ConfirmationRequest) => Promise<boolean>;
  currentPlan: PlanRecord | null;
  historyToggleRef: RefObject<HTMLButtonElement | null>;
  visibleDispatches: DispatchRecord[];
}

export function useDispatchActions({
  applyApplication,
  confirm,
  currentPlan,
  historyToggleRef,
  setBusyAction,
  setError,
  visibleDispatches,
}: DispatchActionsOptions) {
  const [dialogLogicalId, setDialogLogicalId] = useState<string | null>(null);
  const [selectedReviewDispatchId, setSelectedReviewDispatchId] = useState<string | null>(null);
  const dispatchStartInFlightRef = useRef(false);
  const reviewReturnFocusRef = useRef<HTMLElement | null>(null);

  const dialogPackage = dialogLogicalId && currentPlan
    ? currentPlan.packages.find(
        (workPackage) => workPackage.logicalId === dialogLogicalId,
      ) ?? null
    : null;
  const selectedReviewDispatch = useMemo(
    () => visibleDispatches.find(
      (dispatch) => dispatch.id === selectedReviewDispatchId,
    ) ?? null,
    [selectedReviewDispatchId, visibleDispatches],
  );

  useEffect(() => {
    if (selectedReviewDispatchId && !selectedReviewDispatch) {
      setSelectedReviewDispatchId(null);
    }
  }, [selectedReviewDispatch, selectedReviewDispatchId]);

  const closeDialog = useCallback(() => {
    setDialogLogicalId(null);
  }, []);

  const requestConfirmation = useCallback(async (request: ConfirmationRequest) => {
    setError(null);
    try {
      return await confirm(request);
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    }
  }, [confirm, setError]);

  const dispatchPackage = useCallback((workPackage: WorkPackage) => {
    setError(null);
    setDialogLogicalId(workPackage.logicalId);
  }, [setError]);

  const confirmDispatch = useCallback(async (
    model: string,
    reasoningEffort: string,
  ) => {
    if (dispatchStartInFlightRef.current || !currentPlan || !dialogPackage) {
      return;
    }
    dispatchStartInFlightRef.current = true;
    setError(null);
    setBusyAction(`dispatch:${dialogPackage.id}`);
    try {
      applyApplication(await desktopApi.startDispatch(
        currentPlan.id,
        dialogPackage.id,
        model,
        reasoningEffort,
      ));
      closeDialog();
    } catch (cause) {
      setError(errorMessage(cause));
      closeDialog();
    } finally {
      dispatchStartInFlightRef.current = false;
      setBusyAction(null);
    }
  }, [
    applyApplication,
    closeDialog,
    currentPlan,
    dialogPackage,
    setBusyAction,
    setError,
  ]);

  const cancelDispatch = useCallback(async (dispatch: DispatchRecord) => {
    if (!(await requestConfirmation({
      action: "cancel-dispatch",
      subject: dispatch.packageTitle,
    }))) {
      return;
    }
    setError(null);
    setBusyAction(`cancel:${dispatch.id}`);
    try {
      applyApplication(await desktopApi.cancelDispatch(dispatch.id));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyAction(null);
    }
  }, [applyApplication, requestConfirmation, setBusyAction, setError]);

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
      applyApplication(await desktopApi.mergeDispatch(dispatch.id));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyAction(null);
    }
  }, [applyApplication, requestConfirmation, setBusyAction, setError]);

  const openCodexTask = useCallback(async (dispatch: DispatchRecord) => {
    setError(null);
    setBusyAction(`open-codex:${dispatch.id}`);
    try {
      const result = await desktopApi.openCodexTask(dispatch.id);
      if (!result.opened) {
        throw new Error("Codex could not open this thread");
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyAction(null);
    }
  }, [setBusyAction, setError]);

  const openDispatchWorktree = useCallback(async (dispatch: DispatchRecord) => {
    setError(null);
    try {
      const result = await desktopApi.openDispatchWorktree(dispatch.id);
      if (!result.opened) {
        throw new Error("The package worktree could not be opened");
      }
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, [setError]);

  const showReview = useCallback((dispatch: DispatchRecord) => {
    reviewReturnFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    setSelectedReviewDispatchId(dispatch.id);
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
  }, [historyToggleRef]);

  const reviewDispatch = useCallback(async (dispatch: DispatchRecord) => {
    setError(null);
    setBusyAction(`review:${dispatch.id}`);
    setSelectedReviewDispatchId(dispatch.id);
    try {
      applyApplication(await desktopApi.reviewDispatch(dispatch.id));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyAction(null);
    }
  }, [applyApplication, setBusyAction, setError]);

  const acceptAndMergeDispatch = useCallback(async (dispatch: DispatchRecord) => {
    const approved = await requestConfirmation({
      action: "accept-and-merge",
      subject: dispatch.packageTitle,
      unresolvedGaps: dispatch.review?.recommendation !== "approve",
    });
    if (!approved) {
      return;
    }
    setError(null);
    setBusyAction(`accept-and-merge:${dispatch.id}`);
    try {
      applyApplication(await desktopApi.acceptAndMergeDispatch(dispatch.id));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyAction(null);
    }
  }, [applyApplication, requestConfirmation, setBusyAction, setError]);

  const resolveDispatchConflicts = useCallback(async (dispatch: DispatchRecord) => {
    setError(null);
    setBusyAction(`resolve-conflicts:${dispatch.id}`);
    try {
      applyApplication(await desktopApi.resolveDispatchConflicts(dispatch.id));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyAction(null);
    }
  }, [applyApplication, setBusyAction, setError]);

  const requestDispatchChanges = useCallback(async (
    dispatch: DispatchRecord,
    content: string,
  ): Promise<boolean> => {
    setError(null);
    setBusyAction(`request-changes:${dispatch.id}`);
    try {
      applyApplication(await desktopApi.requestDispatchChanges(dispatch.id, content));
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusyAction(null);
    }
  }, [applyApplication, setBusyAction, setError]);

  const retryDispatchRevision = useCallback(async (dispatch: DispatchRecord) => {
    await requestDispatchChanges(dispatch, "");
  }, [requestDispatchChanges]);

  const continueDispatch = useCallback(async (dispatch: DispatchRecord) => {
    setError(null);
    setBusyAction(`continue-dispatch:${dispatch.id}`);
    try {
      applyApplication(await desktopApi.continueDispatch(dispatch.id));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyAction(null);
    }
  }, [applyApplication, setBusyAction, setError]);

  const setDispatchCriterionVerification = useCallback(async (
    dispatch: DispatchRecord,
    criterionId: string,
    verdict: "passed" | "failed" | null,
    evidence: string,
  ): Promise<boolean> => {
    setError(null);
    setBusyAction(`verify-criterion:${dispatch.id}:${criterionId}`);
    try {
      applyApplication(await desktopApi.setDispatchCriterionVerification(
        dispatch.id,
        criterionId,
        verdict,
        evidence,
      ));
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusyAction(null);
    }
  }, [applyApplication, setBusyAction, setError]);

  return {
    acceptAndMergeDispatch,
    cancelDispatch,
    closeDialog,
    closeReview,
    confirmDispatch,
    continueDispatch,
    dialogPackage,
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
    showReview,
  };
}
