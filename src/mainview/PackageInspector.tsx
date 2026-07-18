import { useMemo, useState } from "react";
import type { PlanRecord } from "../shared/rpc";
import type { PackageViewModel } from "./package-view-model";
import { WorkspacePanel } from "./WorkspacePanel";

interface PackageInspectorProps {
  onClose: () => void;
  packageRow: PackageViewModel;
  plan: PlanRecord;
}

type CopyState = "idle" | "copied" | "failed";

export function PackageInspector({
  onClose,
  packageRow,
  plan,
}: PackageInspectorProps) {
  const { dispatch, displayState, index, workPackage } = packageRow;
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const selectedTaskIndex = selectedTaskId
    ? workPackage.tasks.findIndex((task) => task.id === selectedTaskId)
    : -1;
  const selectedTask = selectedTaskIndex >= 0
    ? workPackage.tasks[selectedTaskIndex]
    : undefined;
  const sourceInputs = useMemo(
    () => {
      const sources = new Map(plan.sourceTasks.map((task) => [task.id, task.content]));
      return workPackage.sourceTaskIds.map((id) => sources.get(id) ?? "Unknown source input");
    },
    [plan.sourceTasks, workPackage.sourceTaskIds],
  );
  const dependencyTitles = useMemo(
    () => {
      const titles = new Map(plan.packages.map((item, itemIndex) => [
        item.id,
        `${String(itemIndex + 1).padStart(2, "0")} · ${item.title}`,
      ]));
      return workPackage.dependsOn.map((id) => titles.get(id) ?? id);
    },
    [plan.packages, workPackage.dependsOn],
  );

  async function copyPrompt(): Promise<void> {
    if (!selectedTask) {
      return;
    }
    try {
      await navigator.clipboard.writeText(selectedTask.prompt);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  return (
    <WorkspacePanel
      eyebrow={selectedTask
        ? `Package ${String(index + 1).padStart(2, "0")} · Task ${
          String(selectedTaskIndex + 1).padStart(2, "0")
        }`
        : `Package ${String(index + 1).padStart(2, "0")} of ${plan.packages.length}`}
      id="package-inspector"
      onClose={onClose}
      title={selectedTask?.title ?? workPackage.title}
    >
      {selectedTask ? (
        <div className="bs-package-inspector__task-detail">
          <button
            className="bs-package-inspector__back"
            type="button"
            onClick={() => {
              setSelectedTaskId(null);
              setCopyState("idle");
            }}
          >
            <span aria-hidden="true">←</span>
            Package tasks
          </button>

          <section aria-labelledby="task-goal-heading">
            <h3 id="task-goal-heading">Task goal</h3>
            <p>{selectedTask.description}</p>
          </section>

          <section aria-labelledby="task-acceptance-heading">
            <h3 id="task-acceptance-heading">Acceptance criteria</h3>
            <ul className="bs-package-inspector__criteria">
              {selectedTask.acceptanceCriteria.map((criterion) => (
                <li key={criterion}>{criterion}</li>
              ))}
            </ul>
          </section>

          <section className="bs-package-inspector__prompt" aria-labelledby="task-prompt-heading">
            <header>
              <h3 id="task-prompt-heading">Codex prompt</h3>
              <button
                className="bs-button bs-button--secondary"
                type="button"
                onClick={() => void copyPrompt()}
              >
                {copyState === "copied"
                  ? "Copied"
                  : copyState === "failed"
                    ? "Copy failed"
                    : "Copy prompt"}
              </button>
            </header>
            <pre><code>{selectedTask.prompt}</code></pre>
          </section>
        </div>
      ) : (
        <div className="bs-package-inspector">
          <section className="bs-package-inspector__goal" aria-labelledby="package-goal-heading">
            <div>
              <h3 id="package-goal-heading">Goal</h3>
              <span data-status={displayState.tone}>{displayState.label}</span>
            </div>
            <p>{workPackage.summary}</p>
          </section>

          <section className="bs-package-inspector__tasks" aria-labelledby="package-tasks-heading">
            <header>
              <h3 id="package-tasks-heading">Tasks</h3>
              <span>{workPackage.tasks.length}</span>
            </header>
            <ol>
              {workPackage.tasks.map((task, taskIndex) => (
                <li key={task.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTaskId(task.id);
                      setCopyState("idle");
                    }}
                  >
                    <span aria-hidden="true">{String(taskIndex + 1).padStart(2, "0")}</span>
                    <span>
                      <strong>{task.title}</strong>
                      <small>{task.description}</small>
                      <small>{task.acceptanceCriteria.length} acceptance criteria</small>
                    </span>
                    <span aria-hidden="true">→</span>
                  </button>
                </li>
              ))}
            </ol>
          </section>

          <details className="bs-package-inspector__technical">
            <summary>Technical details</summary>
            <dl>
              <div>
                <dt>Execution</dt>
                <dd>{workPackage.executionMode}</dd>
              </div>
              <div>
                <dt>Commit</dt>
                <dd>{workPackage.commitMessage}</dd>
              </div>
              <div>
                <dt>Depends on</dt>
                <dd>{dependencyTitles.length > 0 ? dependencyTitles.join(", ") : "None"}</dd>
              </div>
              <div>
                <dt>Likely files</dt>
                <dd>
                  {workPackage.likelyFiles.length > 0
                    ? workPackage.likelyFiles.join(", ")
                    : "Discover during execution"}
                </dd>
              </div>
              {dispatch ? (
                <>
                  <div>
                    <dt>Branch</dt>
                    <dd>{dispatch.branch}</dd>
                  </div>
                  <div>
                    <dt>Revision</dt>
                    <dd>{dispatch.revisionNumber}</dd>
                  </div>
                </>
              ) : null}
            </dl>
            <section>
              <h3>Source inputs</h3>
              <ul>
                {sourceInputs.map((source, sourceIndex) => (
                  <li key={`${workPackage.sourceTaskIds[sourceIndex]}:${sourceIndex}`}>
                    {source}
                  </li>
                ))}
              </ul>
            </section>
          </details>
        </div>
      )}
    </WorkspacePanel>
  );
}
