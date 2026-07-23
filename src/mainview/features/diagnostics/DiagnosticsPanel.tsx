import { CheckListIcon, StopCircleIcon } from "@hugeicons/core-free-icons";
import type { ValidationCheck, ValidationSnapshot } from "../../../shared/contracts";
import { AppIcon } from "../../shared/ui";

const statusLabels = {
  idle: "Idle",
  running: "Running",
  pass: "Passed",
  warn: "Warning",
  fail: "Failed",
} as const;

interface DiagnosticsPanelProps {
  activeConsultationCount: number;
  activeDispatchCount: number;
  activeReviewCount: number;
  busy: boolean;
  busyAction: string | null;
  onRun(): Promise<void>;
  onStop(): Promise<void>;
  planningActive: boolean;
  show: boolean;
  validation: ValidationSnapshot | null;
}

function CheckCard({ check }: { check: ValidationCheck }) {
  return (
    <article className="bs-check" data-status={check.status}>
      <span className="bs-check__indicator" aria-hidden="true" />
      <div className="bs-check__content">
        <div className="bs-check__header">
          <h3>{check.title}</h3>
          <span>{statusLabels[check.status]}</span>
        </div>
        <p>{check.detail}</p>
      </div>
    </article>
  );
}

export function DiagnosticsPanel({
  activeConsultationCount,
  activeDispatchCount,
  activeReviewCount,
  busy,
  busyAction,
  onRun,
  onStop,
  planningActive,
  show,
  validation,
}: DiagnosticsPanelProps) {
  if (!show) {
    return null;
  }
  const checks = validation
    ? [validation.database, validation.project, validation.codexCli, validation.appServer]
    : [];
  return (
    <details className="bs-status-panel">
      <summary aria-label="Integration status">
        <i data-status={validation?.overall ?? "idle"} aria-hidden="true" />
        {statusLabels[validation?.overall ?? "idle"]}
      </summary>
      <div className="bs-status-panel__body">
        <div className="bs-diagnostics__actions">
          <p>SQLite, Git, Codex CLI, and App Server</p>
          <div>
            <button
              className="bs-button bs-button--secondary"
              type="button"
              disabled={busy}
              onClick={() => void onRun()}
            >
              <AppIcon icon={CheckListIcon} />
              {busyAction === "validation" ? "Checking…" : "Run checks"}
            </button>
            <button
              className="bs-button bs-button--ghost"
              type="button"
              disabled={
                busy ||
                activeDispatchCount > 0 ||
                activeReviewCount > 0 ||
                activeConsultationCount > 0 ||
                planningActive ||
                validation?.appServer.status === "idle"
              }
              onClick={() => void onStop()}
            >
              <AppIcon icon={StopCircleIcon} />
              Stop App Server
            </button>
          </div>
        </div>
        <div className="bs-check-grid">
          {checks.map((check) => <CheckCard check={check} key={check.title} />)}
        </div>
      </div>
    </details>
  );
}
