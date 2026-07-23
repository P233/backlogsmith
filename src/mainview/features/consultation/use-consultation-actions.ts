import { useCallback, type Dispatch, type SetStateAction } from "react";
import type { ConsultationRecord } from "../../../shared/contracts";
import { desktopApi } from "../../rpc";
import {
  errorMessage,
  type ApplicationActionSink,
  type WorkspacePanelState,
} from "../../shared";

interface ConsultationActionsOptions extends ApplicationActionSink {
  selectedConsultation: ConsultationRecord | null;
  setWorkspacePanel: Dispatch<SetStateAction<WorkspacePanelState>>;
  workspacePanel: WorkspacePanelState;
}

export function useConsultationActions({
  applyApplication,
  selectedConsultation,
  setBusyAction,
  setError,
  setWorkspacePanel,
  workspacePanel,
}: ConsultationActionsOptions) {
  const submitConsultation = useCallback(async (
    question: string,
  ): Promise<boolean> => {
    if (workspacePanel?.kind !== "consultation") {
      return false;
    }
    setError(null);
    setBusyAction(
      `consultation:${selectedConsultation?.id ?? workspacePanel.dispatchId ?? "new"}`,
    );
    try {
      const snapshot = selectedConsultation
        ? await desktopApi.continueConsultation(selectedConsultation.id, question)
        : await desktopApi.startConsultation(
            question,
            workspacePanel.dispatchId ?? undefined,
          );
      applyApplication(snapshot);
      const conversations = snapshot.workspace?.consultations.filter(
        (consultation) => workspacePanel.dispatchId
          ? consultation.scope.kind === "package" &&
            consultation.scope.dispatchId === workspacePanel.dispatchId
          : consultation.scope.kind === "project" &&
            consultation.worktreeId === snapshot.workspace?.project.worktreeId,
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
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusyAction(null);
    }
  }, [
    applyApplication,
    selectedConsultation,
    setBusyAction,
    setError,
    setWorkspacePanel,
    workspacePanel,
  ]);

  const cancelConsultation = useCallback(async (
    consultation: ConsultationRecord,
  ): Promise<void> => {
    setError(null);
    setBusyAction(`cancel-consultation:${consultation.id}`);
    try {
      applyApplication(await desktopApi.cancelConsultation(consultation.id));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyAction(null);
    }
  }, [applyApplication, setBusyAction, setError]);

  return { cancelConsultation, submitConsultation };
}
