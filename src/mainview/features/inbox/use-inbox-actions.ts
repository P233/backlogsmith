import { useCallback } from "react";
import type { TaskStatus } from "../../../shared/contracts";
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

  const updateTask = useCallback(
    async (taskId: string, content: string): Promise<boolean> => {
      setError(null);
      setBusyAction(`task-update:${taskId}`);
      try {
        applyApplication(await desktopApi.updateTask(taskId, content));
        return true;
      } catch (cause) {
        setError(errorMessage(cause));
        return false;
      } finally {
        setBusyAction(null);
      }
    },
    [applyApplication, setBusyAction, setError],
  );

  const setTaskStatus = useCallback(
    async (taskId: string, status: TaskStatus): Promise<boolean> => {
      setError(null);
      setBusyAction(`task-status:${taskId}`);
      try {
        applyApplication(await desktopApi.setTaskStatus(taskId, status));
        return true;
      } catch (cause) {
        setError(errorMessage(cause));
        return false;
      } finally {
        setBusyAction(null);
      }
    },
    [applyApplication, setBusyAction, setError],
  );

  const deleteTask = useCallback(
    async (taskId: string): Promise<boolean> => {
      setError(null);
      setBusyAction(`task-delete:${taskId}`);
      try {
        applyApplication(await desktopApi.deleteTask(taskId));
        return true;
      } catch (cause) {
        setError(errorMessage(cause));
        return false;
      } finally {
        setBusyAction(null);
      }
    },
    [applyApplication, setBusyAction, setError],
  );

  return { createTask, deleteTask, setTaskStatus, updateTask };
}
