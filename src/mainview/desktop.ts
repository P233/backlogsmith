import { Electroview } from "electrobun/view";
import type {
  ApplicationSnapshot,
  BacklogSmithRPC,
  TaskStatus,
  ValidationSnapshot,
} from "../shared/rpc";

const validationListeners = new Set<(snapshot: ValidationSnapshot) => void>();
const applicationListeners = new Set<(snapshot: ApplicationSnapshot) => void>();

const rpc = Electroview.defineRPC<BacklogSmithRPC>({
  maxRequestTime: 240_000,
  handlers: {
    requests: {},
    messages: {
      validationUpdated: (snapshot) => {
        for (const listener of validationListeners) {
          listener(snapshot);
        }
      },
      applicationUpdated: (snapshot) => {
        for (const listener of applicationListeners) {
          listener(snapshot);
        }
      },
    },
  },
});

const desktop = new Electroview({ rpc });

function requests() {
  if (!desktop.rpc) {
    throw new Error("Electrobun RPC is not connected");
  }
  return desktop.rpc.request;
}

export const desktopApi = {
  getStatus: () => requests().getValidationStatus({}),
  runValidation: (projectPath: string) =>
    requests().runValidation(projectPath.trim() ? { projectPath: projectPath.trim() } : {}),
  stopAppServer: () => requests().stopAppServer({}),
  getApplicationState: () => requests().getApplicationState({}),
  refreshProjects: () => requests().refreshProjects({}),
  chooseProjectDirectory: () => requests().chooseProjectDirectory({}),
  openProject: (path: string) => requests().openProject({ path }),
  selectWorktree: (worktreeId: string) => requests().selectWorktree({ worktreeId }),
  createTask: (title: string, details: string) =>
    requests().createTask({ title, details }),
  setTaskStatus: (id: string, status: TaskStatus) =>
    requests().setTaskStatus({ id, status }),
  deleteTask: (id: string) => requests().deleteTask({ id }),
  createPlan: (taskIds: string[]) => requests().createPlan({ taskIds }),
  startDispatch: (planId: string, itemIndexes: number[]) =>
    requests().startDispatch({ planId, itemIndexes }),
  cancelDispatch: (dispatchId: string) =>
    requests().cancelDispatch({ dispatchId }),
  openCodexTask: (dispatchId: string) =>
    requests().openCodexTask({ dispatchId }),
  subscribeValidation(listener: (snapshot: ValidationSnapshot) => void) {
    validationListeners.add(listener);
    return () => {
      validationListeners.delete(listener);
    };
  },
  subscribeApplication(listener: (snapshot: ApplicationSnapshot) => void) {
    applicationListeners.add(listener);
    return () => {
      applicationListeners.delete(listener);
    };
  },
};
