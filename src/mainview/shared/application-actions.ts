import type { ApplicationSnapshot } from "../../shared/contracts";

export interface ApplicationActionSink {
  applyApplication(snapshot: ApplicationSnapshot): void;
  setBusyAction(action: string | null): void;
  setError(message: string | null): void;
}

export function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
