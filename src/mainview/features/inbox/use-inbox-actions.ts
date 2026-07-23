import { useCallback } from "react";
import { desktopApi } from "../../rpc";
import {
  errorMessage,
  type ApplicationActionSink,
} from "../../shared";

interface InboxActionsOptions extends ApplicationActionSink {
  selectedRepositoryId: string | null;
}

export function useInboxActions({
  applyApplication,
  selectedRepositoryId,
  setBusyAction,
  setError,
}: InboxActionsOptions) {
  const createTask = useCallback(async (content: string): Promise<boolean> => {
    if (!selectedRepositoryId) {
      setError("Open a repository before adding requirements");
      return false;
    }
    setError(null);
    setBusyAction("create");
    try {
      applyApplication(await desktopApi.createTask(content));
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusyAction(null);
    }
  }, [applyApplication, selectedRepositoryId, setBusyAction, setError]);

  return { createTask };
}
