import {
  memo,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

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
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) {
      return;
    }
    textarea.style.height = "0";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 144)}px`;
  }, [content]);

  async function submitTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitted = await onSubmit(content.trim());
    if (submitted) {
      setContent("");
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
    <section className="bs-composer-dock" aria-label="Task input">
      <form className="bs-composer" onSubmit={(event) => void submitTask(event)}>
        <label className="bs-field">
          <span className="bs-visually-hidden">What should change?</span>
          <textarea
            ref={textareaRef}
            value={content}
            onChange={(event) => setContent(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Add features, fixes, constraints, or unfinished ideas…"
            maxLength={20_000}
            rows={1}
            required
            disabled={!enabled || busy}
          />
        </label>
        <div className="bs-composer__footer">
          <span>
            {content.length >= 16_000
              ? `${content.length.toLocaleString()}/20,000`
              : "⌘ / Ctrl + Enter"}
          </span>
          <button
            className="bs-button bs-button--primary"
            type="submit"
            aria-keyshortcuts="Meta+Enter Control+Enter"
            disabled={!enabled || busy || content.trim().length === 0}
          >
            <span>{busy ? "Submitting…" : "Add to plan"}</span>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="m4 10 11-6-3.5 12-2.2-4.3L4 10Z" />
            </svg>
          </button>
        </div>
      </form>
    </section>
  );
});
