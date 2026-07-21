import { Cancel01Icon } from "@hugeicons/core-free-icons";
import type { ReactNode } from "react";
import { AppIcon } from "./AppIcon";

interface WorkspacePanelProps {
  children: ReactNode;
  eyebrow: string;
  id: string;
  onClose: () => void;
  title: string;
  variant?: "default" | "wide";
}

export function WorkspacePanel({
  children,
  eyebrow,
  id,
  onClose,
  title,
  variant = "default",
}: WorkspacePanelProps) {
  const headingId = `${id}-heading`;
  return (
    <aside
      className="bs-workspace-panel"
      data-size={variant}
      id={id}
      aria-labelledby={headingId}
    >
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
          <AppIcon icon={Cancel01Icon} />
        </button>
      </header>
      <div className="bs-workspace-panel__body">{children}</div>
    </aside>
  );
}
