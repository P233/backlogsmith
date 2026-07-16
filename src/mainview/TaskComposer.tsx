import { memo, useState, type FormEvent } from "react";

interface TaskComposerProps {
  busy: boolean;
  enabled: boolean;
  onSubmit: (content: string) => Promise<boolean>;
}

export const TaskComposer = memo(function TaskComposer({
  busy,
  enabled,
  onSubmit,
}: TaskComposerProps) {
  const [content, setContent] = useState("");

  async function submitTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitted = await onSubmit(content.trim());
    if (submitted) {
      setContent("");
    }
  }

  return (
    <section className="bs-composer-dock" aria-label="Task input">
      <form className="bs-composer" onSubmit={(event) => void submitTask(event)}>
        <label className="bs-field">
          <span className="bs-visually-hidden">What should change?</span>
          <textarea
            value={content}
            onChange={(event) => setContent(event.target.value)}
            placeholder="Add every feature, fix, constraint, or unfinished idea here. BacklogSmith will reorganize the complete backlog after submission…"
            maxLength={20_000}
            rows={3}
            required
            disabled={!enabled || busy}
          />
        </label>
        <div className="bs-composer__footer">
          <span>{content.length}/20,000</span>
          <button
            className="bs-button bs-button--primary"
            type="submit"
            disabled={!enabled || busy || content.trim().length === 0}
          >
            {busy ? "Submitting…" : "Submit and replan"}
          </button>
        </div>
      </form>
    </section>
  );
});
