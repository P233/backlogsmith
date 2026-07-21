import { FloppyDiskIcon } from "@hugeicons/core-free-icons";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { DispatchTaskResult, PlanItem, PlanRecord } from "../shared/rpc";
import { currentRevisionActivity } from "./dispatch-activity";
import { AppIcon } from "./AppIcon";
import {
  getDispatchTaskProgress,
  type PackageViewModel,
} from "./package-view-model";
import { WorkspacePanel } from "./WorkspacePanel";

interface PackageInspectorProps {
  busyTaskId: string | null;
  onClose: () => void;
  onUpdateTask: (input: {
    acceptanceCriteria: string[];
    packageLogicalId: string;
    planId: string;
    planItemId: string;
    prompt: string;
  }) => Promise<boolean>;
  packageRow: PackageViewModel;
  plan: PlanRecord;
  planningActive: boolean;
}

interface TaskEditorProps {
  busy: boolean;
  disabledReason: string | null;
  index: number;
  item: PlanItem;
  result: DispatchTaskResult | null;
  onSave: (prompt: string, acceptanceCriteria: string[]) => Promise<boolean>;
}

function activityTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function TaskEditor({
  busy,
  disabledReason,
  index,
  item,
  result,
  onSave,
}: TaskEditorProps) {
  const storedCriteria = item.acceptanceCriteria.join("\n");
  const [prompt, setPrompt] = useState(item.prompt);
  const [criteria, setCriteria] = useState(storedCriteria);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setPrompt(item.prompt);
    setCriteria(storedCriteria);
    setFeedback(null);
  }, [item.prompt, storedCriteria]);

  const parsedCriteria = criteria
    .split("\n")
    .map((criterion) => criterion.trim())
    .filter(Boolean);
  const criteriaIssue = parsedCriteria.length > 12
    ? "Use no more than 12 acceptance criteria."
    : parsedCriteria.some((criterion) => criterion.length > 1_000)
      ? "Each acceptance criterion must be 1,000 characters or fewer."
      : null;
  const changed = prompt.trim() !== item.prompt ||
    parsedCriteria.length !== item.acceptanceCriteria.length ||
    parsedCriteria.some((criterion, criterionIndex) =>
      criterion !== item.acceptanceCriteria[criterionIndex]
    );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFeedback(null);
    if (parsedCriteria.length === 0 || criteriaIssue) {
      setFeedback(criteriaIssue ?? "Add at least one acceptance criterion.");
      return;
    }
    setFeedback(
      await onSave(prompt.trim(), parsedCriteria)
        ? "Saved as a new plan revision."
        : "The task update could not be saved.",
    );
  }

  return (
    <details className="bs-package-task">
      <summary>
        <span>{String(index + 1).padStart(2, "0")}</span>
        <strong>{item.title}</strong>
        <small>
          {result
            ? `${result.implementation.replace("_", " ")} · ${result.verification.replace("_", " ")}`
            : `${item.acceptanceCriteria.length} criteria`}
        </small>
      </summary>
      <form onSubmit={(event) => void submit(event)}>
        <p>{item.description}</p>
        {result?.gaps.length ? (
          <div className="bs-package-task__result" data-status={result.implementation}>
            <strong>Reported gap</strong>
            <p>{result.gaps.join(" · ")}</p>
          </div>
        ) : null}
        {disabledReason ? (
          <div className="bs-package-task__notice">{disabledReason}</div>
        ) : null}
        <label className="bs-field">
          <span>Task instructions</span>
          <textarea
            value={prompt}
            disabled={disabledReason !== null || busy}
            maxLength={12_000}
            rows={5}
            onChange={(event) => {
              setPrompt(event.target.value);
              setFeedback(null);
            }}
          />
        </label>
        <label className="bs-field">
          <span>Acceptance criteria</span>
          <textarea
            value={criteria}
            disabled={disabledReason !== null || busy}
            maxLength={12_000}
            rows={4}
            aria-describedby={`task-criteria-help-${item.id}`}
            onChange={(event) => {
              setCriteria(event.target.value);
              setFeedback(null);
            }}
          />
        </label>
        <div className="bs-package-task__footer">
          <span id={`task-criteria-help-${item.id}`}>
            {criteriaIssue ?? "One independently verifiable criterion per line."}
          </span>
          <button
            className="bs-button bs-button--primary"
            type="submit"
            disabled={
              disabledReason !== null ||
              busy ||
              !changed ||
              prompt.trim().length === 0 ||
              parsedCriteria.length === 0 ||
              criteriaIssue !== null
            }
          >
            <AppIcon icon={FloppyDiskIcon} />
            {busy ? "Saving…" : "Save task"}
          </button>
        </div>
        {feedback ? (
          <p
            className="bs-package-task__feedback"
            data-status={feedback.startsWith("Saved") ? "pass" : "fail"}
            role="status"
          >
            {feedback}
          </p>
        ) : null}
      </form>
    </details>
  );
}

export function PackageInspector({
  busyTaskId,
  onClose,
  onUpdateTask,
  packageRow,
  plan,
  planningActive,
}: PackageInspectorProps) {
  const { dispatch, displayState, index, workPackage } = packageRow;
  const sourceInputs = useMemo(() => {
    const sources = new Map(plan.sourceTasks.map((task) => [task.id, task.content]));
    return workPackage.sourceTaskIds.map((id) => sources.get(id) ?? "Unknown source input");
  }, [plan.sourceTasks, workPackage.sourceTaskIds]);
  const dependencyTitles = useMemo(() => {
    const titles = new Map(plan.packages.map((item, itemIndex) => [
      item.id,
      `${String(itemIndex + 1).padStart(2, "0")} · ${item.title}`,
    ]));
    return workPackage.dependsOn.map((id) => titles.get(id) ?? id);
  }, [plan.packages, workPackage.dependsOn]);
  const activity = useMemo(
    () => dispatch ? currentRevisionActivity(dispatch).slice(0, 30) : [],
    [dispatch],
  );
  const dispatchActive = dispatch?.status === "starting" ||
    dispatch?.status === "running" ||
    dispatch?.status === "cancelling";
  const taskProgress = dispatch ? getDispatchTaskProgress(dispatch) : null;

  return (
    <WorkspacePanel
      eyebrow={`Package ${String(index + 1).padStart(2, "0")} of ${plan.packages.length}`}
      id="package-inspector"
      onClose={onClose}
      title={workPackage.title}
      variant="wide"
    >
      <div className="bs-package-inspector">
        <section className="bs-package-inspector__goal" aria-labelledby="package-goal-heading">
          <div>
            <h3 id="package-goal-heading">Goal</h3>
            <span data-status={displayState.tone}>{displayState.label}</span>
          </div>
          <p>{workPackage.summary}</p>
        </section>

        {dispatch?.problem ? (
          <section className="bs-package-inspector__problem" role="alert">
            <div>
              <span>{dispatch.problem.stage} issue</span>
              <strong>{dispatch.problem.message}</strong>
            </div>
            <p>
              {taskProgress?.completed ?? 0} of {taskProgress?.total ?? dispatch.items.length}
              {" "}tasks complete. Existing changes remain in {dispatch.branch}.
            </p>
          </section>
        ) : null}

        {dispatch ? (
          <section
            className="bs-package-inspector__activity"
            aria-labelledby="package-activity-heading"
            aria-busy={dispatchActive}
          >
            <div>
              <h3 id="package-activity-heading">Activity</h3>
              <span>Revision {dispatch.revisionNumber}</span>
            </div>
            {activity.length > 0 ? (
              <ol>
                {activity.map((event) => (
                  <li key={event.id} data-status={event.status}>
                    <span
                      className="bs-package-activity__indicator"
                      aria-hidden="true"
                    />
                    <div>
                      <strong>
                        <span className="bs-visually-hidden">{event.status}: </span>
                        {event.title}
                      </strong>
                      {event.detail ? <p>{event.detail}</p> : null}
                    </div>
                    <time dateTime={event.completedAt ?? event.startedAt}>
                      {activityTime(event.completedAt ?? event.startedAt)}
                    </time>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="bs-package-activity__empty" role="status">
                {dispatchActive
                  ? "Waiting for the next Codex activity…"
                  : "No detailed activity was recorded for this run."}
              </p>
            )}
          </section>
        ) : null}

        <section className="bs-package-inspector__tasks" aria-labelledby="package-tasks-heading">
          <div>
            <h3 id="package-tasks-heading">Tasks</h3>
            <span>{workPackage.tasks.length}</span>
          </div>
          {workPackage.tasks.map((item, taskIndex) => (
            <TaskEditor
              key={item.id}
              busy={busyTaskId === item.id}
              disabledReason={
                dispatch
                  ? "This package has been dispatched. Use Request changes in Review to update it in the existing worktree."
                  : planningActive
                    ? "Task editing is available after plan reorganization finishes."
                    : null
              }
              index={taskIndex}
              item={item}
              result={dispatch?.taskResults.find(
                (result) => result.planItemIndex === taskIndex,
              ) ?? null}
              onSave={(prompt, acceptanceCriteria) => onUpdateTask({
                planId: plan.id,
                packageLogicalId: workPackage.logicalId,
                planItemId: item.id,
                prompt,
                acceptanceCriteria,
              })}
            />
          ))}
        </section>

        <details className="bs-package-inspector__technical">
          <summary>Technical details</summary>
          <dl>
            <div>
              <dt>Execution</dt>
              <dd>{workPackage.executionMode}</dd>
            </div>
            <div>
              <dt>Tasks</dt>
              <dd>{workPackage.tasks.length}</dd>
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
                  <dt>Run</dt>
                  <dd>{displayState.label}</dd>
                </div>
                <div>
                  <dt>Branch</dt>
                  <dd>{dispatch.branch}</dd>
                </div>
                <div>
                  <dt>Worktree</dt>
                  <dd>{dispatch.worktreePath}</dd>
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
    </WorkspacePanel>
  );
}
