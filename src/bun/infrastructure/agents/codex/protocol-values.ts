import type { ExecutionModelOption } from "../../../../shared/contracts";

interface CodexAccount {
  type?: string;
  planType?: string | null;
}

export interface AccountReadResult {
  account?: CodexAccount | null;
  requiresOpenaiAuth?: boolean;
}

interface RateLimitWindow {
  usedPercent?: number;
  resetsAt?: number;
}

export interface RateLimitsResult {
  rateLimits?: {
    primary?: RateLimitWindow | null;
  } | null;
}

export interface AppServerTurn {
  error?: { message?: string } | null;
  id: string;
  items?: unknown[];
  status: string;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function accountSummary(result: AccountReadResult): {
  accountType: string;
  planType: string | null;
  requiresOpenaiAuth: boolean;
} {
  return {
    accountType: result.account?.type ?? "none",
    planType: result.account?.planType ?? null,
    requiresOpenaiAuth: result.requiresOpenaiAuth ?? false,
  };
}

export function agentMessagesFromTurn(turn: { items?: unknown[] }): string[] {
  if (!Array.isArray(turn.items)) {
    return [];
  }
  return turn.items.flatMap((item) =>
    isRecord(item) && item.type === "agentMessage" && typeof item.text === "string"
      ? [item.text]
      : [],
  );
}

export function toAppServerTurn(value: unknown): AppServerTurn | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.status !== "string"
  ) {
    return null;
  }
  return value as unknown as AppServerTurn;
}

export function toExecutionModelOption(value: unknown): ExecutionModelOption | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.model !== "string" ||
    typeof value.displayName !== "string" ||
    typeof value.defaultReasoningEffort !== "string" ||
    !Array.isArray(value.supportedReasoningEfforts) ||
    !value.id.trim() ||
    !value.model.trim() ||
    !value.displayName.trim()
  ) {
    return null;
  }
  const supportedReasoningEfforts = value.supportedReasoningEfforts.flatMap((option) =>
    isRecord(option) &&
      typeof option.reasoningEffort === "string" &&
      option.reasoningEffort.trim()
      ? [{
          reasoningEffort: option.reasoningEffort,
          description: typeof option.description === "string" ? option.description : "",
        }]
      : [],
  );
  if (
    supportedReasoningEfforts.length === 0 ||
    !supportedReasoningEfforts.some(
      (option) => option.reasoningEffort === value.defaultReasoningEffort,
    )
  ) {
    return null;
  }
  return {
    id: value.id,
    model: value.model,
    displayName: value.displayName,
    description: typeof value.description === "string" ? value.description : "",
    isDefault: value.isDefault === true,
    supportedReasoningEfforts,
    defaultReasoningEffort: value.defaultReasoningEffort,
  };
}

export function turnClientUserMessageIds(turn: AppServerTurn): string[] {
  return (turn.items ?? []).flatMap((item) =>
    isRecord(item) &&
      item.type === "userMessage" &&
      typeof item.clientId === "string"
      ? [item.clientId]
      : [],
  );
}
