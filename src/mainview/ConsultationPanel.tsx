import {
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import type {
  ConsultationProposedTask,
  ConsultationRecord,
  ConsultationTurn,
} from "../shared/rpc";
import { WorkspacePanel } from "./WorkspacePanel";

interface ConsultationPanelProps {
  busy: boolean;
  consultation: ConsultationRecord | null;
  conversations: ConsultationRecord[];
  packageTitle: string | null;
  stale: boolean;
  onAddTask: (content: string) => Promise<boolean>;
  onCancel: (consultation: ConsultationRecord) => Promise<void>;
  onClose: () => void;
  onNew: () => void;
  onSelect: (consultationId: string) => void;
  onSubmit: (question: string) => Promise<boolean>;
}

function proposedTaskContent(task: ConsultationProposedTask): string {
  return `${task.title}\n\n${task.details}`;
}

function TurnResponse({
  busy,
  onAddTask,
  turn,
}: {
  busy: boolean;
  onAddTask: (content: string) => Promise<boolean>;
  turn: ConsultationTurn;
}) {
  if (turn.status === "starting" || turn.status === "running") {
    return (
      <div className="bs-consultation-turn__pending" role="status">
        <span aria-hidden="true" />
        Inspecting the current repository…
      </div>
    );
  }
  if (turn.error) {
    return <div className="bs-consultation-turn__error" role="alert">{turn.error}</div>;
  }
  const response = turn.response;
  if (!response) {
    return null;
  }
  return (
    <div className="bs-consultation-response">
      <p className="bs-consultation-response__answer">{response.answer}</p>
      <section className="bs-consultation-response__recommendation">
        <span className="bs-section-label">Recommendation</span>
        <p>{response.recommendation}</p>
      </section>
      {response.options.length > 0 ? (
        <details>
          <summary>Options <span>{response.options.length}</span></summary>
          <div className="bs-consultation-options">
            {response.options.map((option) => (
              <article key={`${option.title}:${option.description}`}>
                <strong>{option.title}</strong>
                <p>{option.description}</p>
                <small>{option.tradeoffs}</small>
              </article>
            ))}
          </div>
        </details>
      ) : null}
      {response.evidence.length > 0 ? (
        <details>
          <summary>Repository evidence <span>{response.evidence.length}</span></summary>
          <ul className="bs-consultation-evidence">
            {response.evidence.map((evidence) => (
              <li key={`${evidence.path}:${evidence.detail}`}>
                <code>{evidence.path}</code>
                <span>{evidence.detail}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {response.openQuestions.length > 0 ? (
        <details>
          <summary>Open questions <span>{response.openQuestions.length}</span></summary>
          <ul className="bs-consultation-list">
            {response.openQuestions.map((question) => <li key={question}>{question}</li>)}
          </ul>
        </details>
      ) : null}
      {response.proposedTasks.length > 0 ? (
        <section className="bs-consultation-tasks">
          <span className="bs-section-label">Optional follow-up</span>
          {response.proposedTasks.map((task) => (
            <article key={`${task.title}:${task.details}`}>
              <div>
                <strong>{task.title}</strong>
                <p>{task.details}</p>
              </div>
              <button
                className="bs-button bs-button--ghost"
                type="button"
                disabled={busy}
                onClick={() => void onAddTask(proposedTaskContent(task))}
              >
                Add to Inbox
              </button>
            </article>
          ))}
        </section>
      ) : null}
    </div>
  );
}

export function ConsultationPanel({
  busy,
  consultation,
  conversations,
  packageTitle,
  stale,
  onAddTask,
  onCancel,
  onClose,
  onNew,
  onSelect,
  onSubmit,
}: ConsultationPanelProps) {
  const [question, setQuestion] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const active = consultation?.status === "starting" || consultation?.status === "running";

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) {
      return;
    }
    textarea.style.height = "0";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 132)}px`;
  }, [question]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitted = await onSubmit(question.trim());
    if (submitted) {
      setQuestion("");
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  return (
    <WorkspacePanel
      eyebrow={packageTitle ? "Package discussion" : "Repository consultation"}
      id="consultation-panel"
      onClose={onClose}
      title={packageTitle ?? "Explore"}
    >
      <div className="bs-consultation">
        <div className="bs-consultation__toolbar">
          <div>
            <span className="bs-consultation__mode">Read only</span>
            {stale ? <span className="bs-consultation__stale">Code changed</span> : null}
          </div>
          {!packageTitle ? (
            <button
              className="bs-button bs-button--ghost"
              type="button"
              disabled={busy || active}
              onClick={onNew}
            >
              New
            </button>
          ) : null}
        </div>

        {conversations.length > 1 || (!consultation && conversations.length > 0) ? (
          <label className="bs-consultation__selector">
            <span>Conversation</span>
            <select
              value={consultation?.id ?? ""}
              disabled={busy || active}
              onChange={(event) => onSelect(event.target.value)}
            >
              {!consultation ? <option value="">New conversation</option> : null}
              {conversations.map((item) => (
                <option key={item.id} value={item.id}>{item.title}</option>
              ))}
            </select>
          </label>
        ) : null}

        <div className="bs-consultation__thread" aria-live="polite">
          {consultation ? (
            consultation.turns.map((turn) => (
              <article className="bs-consultation-turn" key={turn.id}>
                <div className="bs-consultation-turn__question">
                  <span>You</span>
                  <p>{turn.question}</p>
                </div>
                <div className="bs-consultation-turn__answer">
                  <span>Codex</span>
                  <TurnResponse busy={busy} onAddTask={onAddTask} turn={turn} />
                </div>
              </article>
            ))
          ) : (
            <div className="bs-empty bs-empty--consultation">
              <strong>{packageTitle ? "Discuss this implementation" : "Explore before changing code"}</strong>
              <p>
                Ask about feasibility, architecture, tradeoffs, risks, or possible next steps.
                Codex can inspect the repository but cannot modify it in this mode.
              </p>
            </div>
          )}
        </div>

        <form className="bs-consultation-composer" onSubmit={(event) => void submit(event)}>
          {stale ? (
            <p>
              The repository changed after the last answer. Your next question will inspect
              the current state.
            </p>
          ) : null}
          <textarea
            ref={textareaRef}
            value={question}
            rows={1}
            maxLength={20_000}
            placeholder={consultation ? "Ask a follow-up…" : "Ask about this codebase…"}
            aria-label={consultation ? "Follow-up question" : "Repository question"}
            disabled={busy || active}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          <div>
            {active && consultation ? (
              <button
                className="bs-button bs-button--ghost"
                type="button"
                disabled={busy}
                onClick={() => void onCancel(consultation)}
              >
                Stop
              </button>
            ) : <span>⌘ / Ctrl + Enter</span>}
            <button
              className="bs-button bs-button--primary"
              type="submit"
              disabled={busy || active || question.trim().length === 0}
            >
              {active ? "Thinking…" : consultation ? "Ask follow-up" : "Explore"}
            </button>
          </div>
        </form>
      </div>
    </WorkspacePanel>
  );
}
