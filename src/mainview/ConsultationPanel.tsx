import {
  Add01Icon,
  InboxDownloadIcon,
  RefreshIcon,
  SearchCodeIcon,
  SentIcon,
  StopCircleIcon,
  ViewOffIcon,
} from "@hugeicons/core-free-icons";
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
import { AppIcon } from "./AppIcon";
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
  packageDiscussion,
  turn,
}: {
  busy: boolean;
  onAddTask: (content: string) => Promise<boolean>;
  packageDiscussion: boolean;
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
  const inboxEffect = packageDiscussion
    ? "Creates a new backlog task and reorganizes the plan. It does not patch this package."
    : "Creates a new backlog task and reorganizes the plan. It does not change code directly.";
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
          <p className="bs-consultation-tasks__effect">{inboxEffect}</p>
          {response.proposedTasks.map((task) => (
            <article key={`${task.title}:${task.details}`}>
              <div>
                <strong>{task.title}</strong>
                <p>{task.details}</p>
              </div>
              <button
                className="bs-button bs-button--ghost"
                type="button"
                aria-label={`Add “${task.title}” to Inbox`}
                title={inboxEffect}
                disabled={busy}
                onClick={() => void onAddTask(proposedTaskContent(task))}
              >
                <AppIcon icon={InboxDownloadIcon} size={14} />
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
            <span
              className="bs-consultation__mode"
              title="Codex can inspect files here but cannot modify them"
            >
              <AppIcon icon={ViewOffIcon} size={13} />
              Code read-only
            </span>
            {stale ? (
              <span className="bs-consultation__stale">
                <AppIcon icon={RefreshIcon} size={13} />
                Code changed
              </span>
            ) : null}
          </div>
          {!packageTitle ? (
            <button
              className="bs-button bs-button--ghost"
              type="button"
              disabled={busy || active}
              onClick={onNew}
            >
              <AppIcon icon={Add01Icon} size={14} />
              New
            </button>
          ) : null}
        </div>

        <p className="bs-consultation__guidance" id="consultation-guidance">
          {packageTitle
            ? "This continues the package’s existing Codex conversation without editing files. Return to Review and use Request changes to implement an approved change."
            : "Codex can inspect the current repository without editing files. Add a proposed follow-up to Inbox only when you want it included in the next plan revision."}
        </p>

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
                  <TurnResponse
                    busy={busy}
                    onAddTask={onAddTask}
                    packageDiscussion={Boolean(packageTitle)}
                    turn={turn}
                  />
                </div>
              </article>
            ))
          ) : (
            <div className="bs-empty bs-empty--consultation">
              <strong>
                {packageTitle
                  ? "Discuss this implementation before revising it"
                  : "Explore before changing code"}
              </strong>
              <p>
                Ask about feasibility, architecture, tradeoffs, risks, or possible next steps
                before deciding what work to approve.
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
            placeholder={consultation
              ? "Ask a read-only follow-up…"
              : "Ask a read-only question about this codebase…"}
            aria-label={consultation ? "Follow-up question" : "Repository question"}
            aria-describedby="consultation-guidance"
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
                <AppIcon icon={StopCircleIcon} size={14} />
                Stop
              </button>
            ) : <span>⌘ / Ctrl + Enter</span>}
            <button
              className="bs-button bs-button--primary"
              type="submit"
              disabled={busy || active || question.trim().length === 0}
            >
              <AppIcon
                icon={consultation ? SentIcon : SearchCodeIcon}
                size={15}
              />
              {active ? "Thinking…" : consultation ? "Ask follow-up" : "Explore"}
            </button>
          </div>
        </form>
      </div>
    </WorkspacePanel>
  );
}
