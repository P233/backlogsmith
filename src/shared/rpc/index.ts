import type { RPCSchema } from "electrobun";
import type {
  ApplicationSnapshot,
  ConfirmationRequest,
  ExecutionModelOption,
  TaskStatus,
  ValidationSnapshot,
} from "../contracts";

export type BacklogSmithRPC = {
  bun: RPCSchema<{
    requests: {
      getValidationStatus: {
        params: Record<string, never>;
        response: ValidationSnapshot;
      };
      runValidation: {
        params: { projectPath?: string };
        response: ValidationSnapshot;
      };
      stopAppServer: {
        params: Record<string, never>;
        response: ValidationSnapshot;
      };
      getApplicationState: {
        params: Record<string, never>;
        response: ApplicationSnapshot;
      };
      refreshProjects: {
        params: Record<string, never>;
        response: ApplicationSnapshot;
      };
      chooseProjectDirectory: {
        params: Record<string, never>;
        response: { path: string | null };
      };
      confirmAction: {
        params: ConfirmationRequest;
        response: { confirmed: boolean };
      };
      openProject: {
        params: { path: string };
        response: ApplicationSnapshot;
      };
      selectWorktree: {
        params: { worktreeId: string };
        response: ApplicationSnapshot;
      };
      createTask: {
        params: { content: string };
        response: ApplicationSnapshot;
      };
      updateTask: {
        params: { taskId: string; content: string };
        response: ApplicationSnapshot;
      };
      setTaskStatus: {
        params: { taskId: string; status: TaskStatus };
        response: ApplicationSnapshot;
      };
      deleteTask: {
        params: { taskId: string };
        response: ApplicationSnapshot;
      };
      replan: {
        params: Record<string, never>;
        response: ApplicationSnapshot;
      };
      updatePlanItem: {
        params: {
          planId: string;
          packageLogicalId: string;
          planItemId: string;
          prompt: string;
          acceptanceCriteria: string[];
        };
        response: ApplicationSnapshot;
      };
      listExecutionModels: {
        params: Record<string, never>;
        response: ExecutionModelOption[];
      };
      startDispatch: {
        params: {
          planId: string;
          packageId: string;
          model: string;
          reasoningEffort: string;
        };
        response: ApplicationSnapshot;
      };
      cancelDispatch: {
        params: { dispatchId: string };
        response: ApplicationSnapshot;
      };
      reviewDispatch: {
        params: { dispatchId: string };
        response: ApplicationSnapshot;
      };
      acceptDispatchReview: {
        params: { dispatchId: string };
        response: ApplicationSnapshot;
      };
      acceptAndMergeDispatch: {
        params: { dispatchId: string };
        response: ApplicationSnapshot;
      };
      resolveDispatchConflicts: {
        params: { dispatchId: string };
        response: ApplicationSnapshot;
      };
      requestDispatchChanges: {
        params: { dispatchId: string; content: string };
        response: ApplicationSnapshot;
      };
      continueDispatch: {
        params: { dispatchId: string };
        response: ApplicationSnapshot;
      };
      setDispatchCriterionVerification: {
        params: {
          criterionId: string;
          dispatchId: string;
          evidence: string;
          verdict: "passed" | "failed" | null;
        };
        response: ApplicationSnapshot;
      };
      startConsultation: {
        params: { question: string; dispatchId?: string };
        response: ApplicationSnapshot;
      };
      continueConsultation: {
        params: { consultationId: string; question: string };
        response: ApplicationSnapshot;
      };
      cancelConsultation: {
        params: { consultationId: string };
        response: ApplicationSnapshot;
      };
      mergeDispatch: {
        params: { dispatchId: string };
        response: ApplicationSnapshot;
      };
      openCodexTask: {
        params: { dispatchId: string };
        response: { opened: boolean };
      };
      openDispatchWorktree: {
        params: { dispatchId: string };
        response: { opened: boolean };
      };
    };
    messages: Record<string, never>;
  }>;
  webview: RPCSchema<{
    requests: Record<string, never>;
    messages: {
      validationUpdated: ValidationSnapshot;
      applicationUpdated: ApplicationSnapshot;
    };
  }>;
};
