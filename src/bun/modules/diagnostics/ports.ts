import type {
  ProjectProbeResult,
  ValidationSnapshot,
} from "../../../shared/contracts";

export interface CodexCliProbeResolution {
  command: string;
  source: string;
  version: string;
  warning: string | null;
}

export interface CodexAccountProbe {
  accountType: string;
  planType: string | null;
  requiresOpenaiAuth: boolean;
  usedPercent: number | null;
  resetsAt: number | null;
}

export interface ValidationAppServer {
  connect(command: string): Promise<CodexAccountProbe>;
  stop(): Promise<void>;
}

export interface DiagnosticsAdapters {
  probeProject(path: string): Promise<ProjectProbeResult>;
  resolveCodex(): Promise<CodexCliProbeResolution>;
}

export interface DiagnosticsStore {
  healthCheck(): void;
  recordValidation(snapshot: ValidationSnapshot): number;
}
