import { useEffect, useMemo, useState } from "react";
import type { ValidationCheck, ValidationSnapshot } from "../shared/rpc";
import { desktopApi } from "./desktop";

const statusLabels = {
  idle: "Idle",
  running: "Running",
  pass: "Passed",
  warn: "Warning",
  fail: "Failed",
} as const;

function CheckCard({ check }: { check: ValidationCheck }) {
  const metadata = Object.entries(check.metadata ?? {});
  return (
    <article className="bs-check" data-status={check.status}>
      <div className="bs-check__header">
        <span className="bs-check__indicator" aria-hidden="true" />
        <h2 className="bs-check__title">{check.title}</h2>
        <span className="bs-check__status">{statusLabels[check.status]}</span>
      </div>
      <p className="bs-check__detail">{check.detail}</p>
      {metadata.length > 0 ? (
        <dl className="bs-check__metadata">
          {metadata.map(([key, value]) => (
            <div className="bs-check__metadata-row" key={key}>
              <dt>{key}</dt>
              <dd>{value === null ? "—" : String(value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </article>
  );
}

function App() {
  const [snapshot, setSnapshot] = useState<ValidationSnapshot | null>(null);
  const [projectPath, setProjectPath] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = desktopApi.subscribe(setSnapshot);
    void desktopApi.getStatus().then(setSnapshot).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : String(cause));
    });
    return unsubscribe;
  }, []);

  const checks = useMemo(
    () =>
      snapshot
        ? [snapshot.database, snapshot.project, snapshot.codexCli, snapshot.appServer]
        : [],
    [snapshot],
  );
  const isRunning = snapshot?.overall === "running";

  async function runValidation() {
    setError(null);
    try {
      setSnapshot(await desktopApi.runValidation(projectPath));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  async function stopAppServer() {
    setError(null);
    try {
      setSnapshot(await desktopApi.stopAppServer());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  return (
    <main className="bs-shell">
      <header className="bs-hero">
        <div>
          <p className="bs-eyebrow">BacklogSmith · Electrobun spike</p>
          <h1 className="bs-hero__title">Desktop integration validation</h1>
          <p className="bs-hero__summary">
            Verify the lightweight runtime boundary before building the task planner.
          </p>
        </div>
        <div className="bs-runtime" aria-label="Runtime information">
          <span>{snapshot?.runtime.platform ?? "—"}</span>
          <span>{snapshot?.runtime.architecture ?? "—"}</span>
          <span>Bun {snapshot?.runtime.bunVersion ?? "—"}</span>
        </div>
      </header>

      <section className="bs-controls" aria-labelledby="validation-target-title">
        <div className="bs-field">
          <label id="validation-target-title" htmlFor="project-path">
            Repository to probe
          </label>
          <input
            id="project-path"
            className="bs-input"
            value={projectPath}
            onChange={(event) => setProjectPath(event.target.value)}
            placeholder="/absolute/path/to/project"
            spellCheck={false}
          />
          <p>Only Git metadata is read; source files are not scanned by this validation.</p>
        </div>
        <div className="bs-actions">
          <button
            className="bs-button bs-button--primary"
            type="button"
            onClick={() => void runValidation()}
            disabled={isRunning}
          >
            {isRunning ? "Validating…" : "Run validation"}
          </button>
          <button
            className="bs-button bs-button--secondary"
            type="button"
            onClick={() => void stopAppServer()}
            disabled={isRunning || snapshot?.appServer.status === "idle"}
          >
            Stop App Server
          </button>
        </div>
      </section>

      {error ? <div className="bs-error" role="alert">{error}</div> : null}

      <section className="bs-summary" aria-live="polite">
        <div>
          <span className="bs-summary__label">Overall</span>
          <strong className="bs-summary__value" data-status={snapshot?.overall ?? "idle"}>
            {statusLabels[snapshot?.overall ?? "idle"]}
          </strong>
        </div>
        <span className="bs-summary__time">
          {snapshot?.checkedAt
            ? `Last checked ${new Date(snapshot.checkedAt).toLocaleString()}`
            : "Not checked yet"}
        </span>
      </section>

      <section className="bs-grid" aria-label="Validation checks">
        {checks.map((check) => (
          <CheckCard check={check} key={check.title} />
        ))}
      </section>
    </main>
  );
}

export default App;
