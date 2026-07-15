import { Electroview } from "electrobun/view";
import type { BacklogSmithRPC, ValidationSnapshot } from "../shared/rpc";

const listeners = new Set<(snapshot: ValidationSnapshot) => void>();

const rpc = Electroview.defineRPC<BacklogSmithRPC>({
  maxRequestTime: 60_000,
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
  subscribe(listener: (snapshot: ValidationSnapshot) => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
