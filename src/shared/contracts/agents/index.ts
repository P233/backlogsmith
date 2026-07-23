export interface ExecutionReasoningEffortOption {
  reasoningEffort: string;
  description: string;
}

export interface ExecutionModelOption {
  id: string;
  model: string;
  displayName: string;
  description: string;
  isDefault: boolean;
  supportedReasoningEfforts: ExecutionReasoningEffortOption[];
  defaultReasoningEffort: string;
}
