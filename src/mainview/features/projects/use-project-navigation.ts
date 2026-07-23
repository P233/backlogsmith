import { useCallback, useRef, useState } from "react";
import type { ApplicationSnapshot } from "../../../shared/contracts";
import { desktopApi } from "../../rpc";
import {
  errorMessage,
  type ApplicationActionSink,
} from "../../shared";

interface ProjectNavigationOptions extends ApplicationActionSink {
  clearWorkspaceUi(): void;
}

export function useProjectNavigation({
  applyApplication,
  clearWorkspaceUi,
  setBusyAction,
  setError,
}: ProjectNavigationOptions) {
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const navigationInFlightRef = useRef(false);

  const refreshProjects = useCallback(async () => {
    if (navigationInFlightRef.current) {
      return;
    }
    setDiscoveryError(null);
    setDiscovering(true);
    try {
      applyApplication(await desktopApi.refreshProjects());
    } catch (cause) {
      setDiscoveryError(errorMessage(cause));
    } finally {
      setDiscovering(false);
    }
  }, [applyApplication]);

  const runProjectNavigation = useCallback(async (
    action: "load" | "select-worktree",
    request: () => Promise<ApplicationSnapshot>,
  ) => {
    if (navigationInFlightRef.current) {
      return;
    }
    navigationInFlightRef.current = true;
    clearWorkspaceUi();
    setError(null);
    setBusyAction(action);
    try {
      applyApplication(await request());
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      navigationInFlightRef.current = false;
      setBusyAction(null);
    }
  }, [applyApplication, clearWorkspaceUi, setBusyAction, setError]);

  const openProject = useCallback(async (path: string) => {
    await runProjectNavigation("load", () => desktopApi.openProject(path));
  }, [runProjectNavigation]);

  const chooseProjectDirectory = useCallback(async () => {
    if (navigationInFlightRef.current) {
      return;
    }
    setError(null);
    try {
      const result = await desktopApi.chooseProjectDirectory();
      if (result.path) {
        await openProject(result.path);
      }
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, [openProject, setError]);

  const selectWorktree = useCallback(async (worktreeId: string) => {
    await runProjectNavigation(
      "select-worktree",
      () => desktopApi.selectWorktree(worktreeId),
    );
  }, [runProjectNavigation]);

  return {
    chooseProjectDirectory,
    discovering,
    discoveryError,
    openProject,
    refreshProjects,
    selectWorktree,
  };
}
