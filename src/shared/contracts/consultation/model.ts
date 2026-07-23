export type ConsultationStatus =
  | "starting"
  | "running"
  | "completed"
  | "failed"
  | "interrupted";

export interface ConsultationEvidence {
  path: string;
  detail: string;
}

export interface ConsultationOption {
  title: string;
  description: string;
  tradeoffs: string;
}

export interface ConsultationProposedTask {
  title: string;
  details: string;
}

export interface ConsultationResponse {
  answer: string;
  evidence: ConsultationEvidence[];
  options: ConsultationOption[];
  recommendation: string;
  openQuestions: string[];
  proposedTasks: ConsultationProposedTask[];
}

export interface ConsultationTurn {
  id: string;
  question: string;
  status: ConsultationStatus;
  response: ConsultationResponse | null;
  codexTurnId: string | null;
  model: string | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

export type ConsultationScope =
  | { kind: "project" }
  | {
      kind: "package";
      dispatchId: string;
      packageTitle: string;
    };

export interface ConsultationRecord {
  schemaVersion: 1;
  id: string;
  repositoryId: string;
  worktreeId: string;
  worktreePath: string;
  repositoryHead: string;
  repositoryDirty: boolean;
  contextFingerprint: string;
  scope: ConsultationScope;
  title: string;
  threadId: string | null;
  model: string | null;
  status: ConsultationStatus;
  turns: ConsultationTurn[];
  createdAt: string;
  updatedAt: string;
}
