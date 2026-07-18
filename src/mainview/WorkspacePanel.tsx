import type { ReactNode } from "react";

interface WorkspacePanelProps {
  children: ReactNode;
  eyebrow: string;
  id: string;
  onClose: () => void;
  title: string;
}

export function WorkspacePanel({
  children,
  eyebrow,
  id,
  onClose,
  title,
}: WorkspacePanelProps) {
  const headingId = `${id}-heading`;
  return (
    <aside className="bs-workspace-panel" id={id} aria-labelledby={headingId}>
      <header className="bs-workspace-panel__header">
        <div>
          <span className="bs-section-label">{eyebrow}</span>
          <h2 id={headingId}>{title}</h2>
        </div>
        <button
          className="bs-icon-button"
          type="button"
          aria-label={`Close ${title}`}
          title={`Close ${title}`}
          onClick={onClose}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </header>
      <div className="bs-workspace-panel__body">{children}</div>
    </aside>
  );
}
