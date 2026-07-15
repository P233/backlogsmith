import { useMemo } from "react";
import type { PlanRecord } from "../shared/rpc";

interface PlanViewProps {
  plan: PlanRecord;
}

export function PlanView({ plan }: PlanViewProps) {
  const sourceTitles = useMemo(
    () => new Map(plan.sourceTasks.map((task) => [task.id, task.title])),
    [plan.sourceTasks],
  );

  return (
    <section className="bs-plan" aria-labelledby="plan-heading">
      <header className="bs-plan__header">
        <div>
          <span className="bs-section-label">Latest plan</span>
          <h2 id="plan-heading">{plan.title}</h2>
          <p>{plan.summary}</p>
        </div>
        <dl className="bs-plan__metadata">
          <div>
            <dt>Model</dt>
            <dd>{plan.model}</dd>
          </div>
          <div>
            <dt>Repository</dt>
            <dd>{plan.repositoryHead.slice(0, 8)}{plan.repositoryDirty ? " · dirty" : " · clean"}</dd>
          </div>
          <div>
            <dt>Context</dt>
            <dd>{plan.contextFiles.length} files</dd>
          </div>
        </dl>
      </header>

      <ol className="bs-plan__items">
        {plan.items.map((item, index) => (
          <li key={`${plan.id}-${index}`}>
            <article className="bs-plan-item">
              <div className="bs-plan-item__order" aria-hidden="true">
                {String(index + 1).padStart(2, "0")}
              </div>
              <div className="bs-plan-item__body">
                <h3>{item.title}</h3>
                <p className="bs-plan-item__description">{item.description}</p>
                <div className="bs-plan-item__sources" aria-label="Source tasks">
                  {item.sourceTaskIds.map((id) => (
                    <span key={id}>{sourceTitles.get(id) ?? "Unknown source task"}</span>
                  ))}
                </div>
                <details className="bs-plan-item__prompt">
                  <summary>Codex prompt</summary>
                  <p>{item.prompt}</p>
                </details>
                <div className="bs-plan-item__acceptance">
                  <h4>Acceptance criteria</h4>
                  <ul>
                    {item.acceptanceCriteria.map((criterion) => (
                      <li key={criterion}>{criterion}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </article>
          </li>
        ))}
      </ol>

      {plan.risks.length > 0 ? (
        <aside className="bs-plan__risks" aria-label="Planning risks">
          <h3>Risks and assumptions</h3>
          <ul>
            {plan.risks.map((risk) => <li key={risk}>{risk}</li>)}
          </ul>
        </aside>
      ) : null}
    </section>
  );
}
