import { Electroview } from "electrobun/view";
import type {
  BacklogSmithRPC,
  TaskStatus,
  ValidationSnapshot,
} from "../shared/rpc";

const listeners = new Set<(snapshot: ValidationSnapshot) => void>();

const rpc = Electroview.defineRPC<BacklogSmithRPC>({
  maxRequestTime: 240_000,
  handlers: {
    requests: {},
    messages: {
      validationUpdated: (snapshot) => {
        for (const listener of listeners) {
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
  loadWorkspace: (projectPath: string) => requests().loadWorkspace({ projectPath }),
  createTask: (projectPath: string, title: string, details: string) =>
    requests().createTask({ projectPath, title, details }),
  setTaskStatus: (projectPath: string, id: string, status: TaskStatus) =>
    requests().setTaskStatus({ projectPath, id, status }),
  deleteTask: (projectPath: string, id: string) =>
    requests().deleteTask({ projectPath, id }),
  createPlan: (projectPath: string, taskIds: string[]) =>
    requests().createPlan({ projectPath, taskIds }),
  subscribe(listener: (snapshot: ValidationSnapshot) => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
