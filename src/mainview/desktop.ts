import { Electroview } from "electrobun/view";
import type {
  ApplicationSnapshot,
  BacklogSmithRPC,
  ConfirmationRequest,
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
  confirmAction: (request: ConfirmationRequest) =>
    requests().confirmAction(request),
  openProject: (path: string) => requests().openProject({ path }),
  selectWorktree: (worktreeId: string) => requests().selectWorktree({ worktreeId }),
  createTask: (content: string) => requests().createTask({ content }),
  setTaskStatus: (id: string, status: TaskStatus) =>
    requests().setTaskStatus({ id, status }),
  deleteTask: (id: string) => requests().deleteTask({ id }),
  replan: () => requests().replan({}),
  updatePlanItem: (params: {
    acceptanceCriteria: string[];
    packageLogicalId: string;
    planId: string;
    planItemId: string;
    prompt: string;
  }) => requests().updatePlanItem(params),
  startDispatch: (planId: string, packageId: string) =>
    requests().startDispatch({ planId, packageId }),
  cancelDispatch: (dispatchId: string) =>
    requests().cancelDispatch({ dispatchId }),
  reviewDispatch: (dispatchId: string) =>
    requests().reviewDispatch({ dispatchId }),
  acceptDispatchReview: (dispatchId: string) =>
    requests().acceptDispatchReview({ dispatchId }),
  requestDispatchChanges: (dispatchId: string, content: string) =>
    requests().requestDispatchChanges({ dispatchId, content }),
  setDispatchCriterionVerification: (
    dispatchId: string,
    criterionId: string,
    verdict: "passed" | "failed" | null,
    evidence: string,
  ) => requests().setDispatchCriterionVerification({
    dispatchId,
    criterionId,
    verdict,
    evidence,
  }),
  startConsultation: (question: string, dispatchId?: string) =>
    requests().startConsultation({
      question,
      ...(dispatchId ? { dispatchId } : {}),
    }),
  continueConsultation: (consultationId: string, question: string) =>
    requests().continueConsultation({ consultationId, question }),
  cancelConsultation: (consultationId: string) =>
    requests().cancelConsultation({ consultationId }),
  mergeDispatch: (dispatchId: string) =>
    requests().mergeDispatch({ dispatchId }),
  openCodexTask: (dispatchId: string) =>
    requests().openCodexTask({ dispatchId }),
  openDispatchWorktree: (dispatchId: string) =>
    requests().openDispatchWorktree({ dispatchId }),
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
