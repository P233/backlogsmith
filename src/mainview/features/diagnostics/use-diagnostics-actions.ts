import { useCallback } from "react";
import type { ValidationSnapshot } from "../../../shared/contracts";
import { desktopApi } from "../../rpc";
import { errorMessage } from "../../shared";

interface DiagnosticsActionsOptions {
  projectPath: string;
  setBusyAction(action: string | null): void;
  setError(message: string | null): void;
  setValidation(snapshot: ValidationSnapshot): void;
}

export function useDiagnosticsActions({
  projectPath,
  setBusyAction,
  setError,
  setValidation,
}: DiagnosticsActionsOptions) {
  const runValidation = useCallback(async () => {
    setError(null);
    setBusyAction("validation");
    try {
      setValidation(await desktopApi.runValidation(projectPath));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyAction(null);
    }
  }, [projectPath, setBusyAction, setError, setValidation]);

  const stopAppServer = useCallback(async () => {
    setError(null);
    setBusyAction("stop");
    try {
      setValidation(await desktopApi.stopAppServer());
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyAction(null);
    }
  }, [setBusyAction, setError, setValidation]);

  return { runValidation, stopAppServer };
}
