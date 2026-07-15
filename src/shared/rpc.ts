import type { RPCSchema } from "electrobun";

export type CheckStatus = "idle" | "running" | "pass" | "warn" | "fail";

export interface ValidationCheck {
  status: CheckStatus;
  title: string;
  detail: string;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface ValidationSnapshot {
  overall: CheckStatus;
  checkedAt: string | null;
  runtime: {
    platform: string;
    architecture: string;
    bunVersion: string;
  };
  database: ValidationCheck;
  project: ValidationCheck;
  codexCli: ValidationCheck;
  appServer: ValidationCheck;
}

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
    };
    messages: Record<string, never>;
  }>;
  webview: RPCSchema<{
    requests: Record<string, never>;
    messages: {
      validationUpdated: ValidationSnapshot;
    };
  }>;
};
