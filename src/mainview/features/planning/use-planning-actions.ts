import { useCallback } from "react";
import { desktopApi } from "../../rpc";
import {
  errorMessage,
  type ApplicationActionSink,
} from "../../shared";

export interface PlanItemUpdateInput {
  acceptanceCriteria: string[];
  packageLogicalId: string;
  planId: string;
  planItemId: string;
  prompt: string;
}

export function usePlanningActions({
  applyApplication,
  setBusyAction,
  setError,
}: ApplicationActionSink) {
  const replan = useCallback(async () => {
    setError(null);
    try {
      applyApplication(await desktopApi.replan());
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, [applyApplication, setError]);

  const updatePlanItem = useCallback(async (
    input: PlanItemUpdateInput,
  ): Promise<boolean> => {
    setError(null);
    setBusyAction(`plan-item:${input.planItemId}`);
    try {
      applyApplication(await desktopApi.updatePlanItem(input));
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusyAction(null);
    }
  }, [applyApplication, setBusyAction, setError]);

  return { replan, updatePlanItem };
}
