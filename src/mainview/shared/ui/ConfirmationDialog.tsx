import { InformationCircleIcon } from "@hugeicons/core-free-icons";
import { useEffect, useRef } from "react";
import type { ConfirmationRequest } from "../../../shared/contracts";
import { AppIcon } from "./AppIcon";

export interface PendingConfirmation {
  request: ConfirmationRequest;
  resolve: (confirmed: boolean) => void;
}

type ConfirmationTone = "question" | "warning" | "danger";

interface ConfirmationCopy {
  title: string;
  body: string;
  confirmLabel: string;
  dismissLabel: string;
  tone: ConfirmationTone;
}

function hasUnresolvedGaps(request: ConfirmationRequest): boolean {
  return (
    (request.action === "accept-review" || request.action === "accept-and-merge") &&
    request.unresolvedGaps
  );
}

function confirmationCopy(request: ConfirmationRequest): ConfirmationCopy {
  switch (request.action) {
    case "dispatch-package":
      return {
        title: "Dispatch this package?",
        body: `BacklogSmith will create an isolated worktree for “${request.subject}” at ${request.repositoryHead.slice(0, 8)}. Nothing is pushed or merged automatically.`,
        confirmLabel: "Dispatch",
        dismissLabel: "Not now",
        tone: "question",
      };
    case "cancel-dispatch":
      return {
        title: "Cancel this dispatch?",
        body: `The active agent run for “${request.subject}” will stop. Any changes it already made stay in its worktree.`,
        confirmLabel: "Cancel dispatch",
        dismissLabel: "Keep running",
        tone: "danger",
      };
    case "merge-dispatch":
      return {
        title: "Merge into the base worktree?",
        body: `BacklogSmith will make one verified commit for “${request.subject}” and merge it. Nothing is pushed.`,
        confirmLabel: "Merge",
        dismissLabel: "Not now",
        tone: "question",
      };
    case "accept-review":
      return {
        title: "Accept this review?",
        body: `“${request.subject}” will be marked accepted.`,
        confirmLabel: "Accept review",
        dismissLabel: "Keep reviewing",
        tone: request.unresolvedGaps ? "warning" : "question",
      };
    case "accept-and-merge":
      return {
        title: "Accept and merge?",
        body: `BacklogSmith will make one verified commit for “${request.subject}” and merge it. Nothing is pushed.`,
        confirmLabel: "Accept & merge",
        dismissLabel: "Keep reviewing",
        tone: request.unresolvedGaps ? "warning" : "question",
      };
  }
}

interface ConfirmationDialogProps {
  onResolve: (confirmed: boolean) => void;
  pending: PendingConfirmation | null;
}

export function ConfirmationDialog({ onResolve, pending }: ConfirmationDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !pending) {
      return;
    }
    dialog.showModal();
    window.requestAnimationFrame(() => confirmRef.current?.focus());
    return () => {
      if (dialog.open) {
        dialog.close();
      }
    };
  }, [pending]);

  if (!pending) {
    return null;
  }

  const copy = confirmationCopy(pending.request);

  return (
    <dialog
      ref={dialogRef}
      className="bs-confirm-dialog"
      data-tone={copy.tone}
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-body"
      onCancel={(event) => {
        event.preventDefault();
        onResolve(false);
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onResolve(false);
        }
      }}
    >
      <form
        className="bs-confirm-dialog__surface"
        onSubmit={(event) => {
          event.preventDefault();
          onResolve(true);
        }}
      >
        <h2 id="confirm-dialog-title">{copy.title}</h2>
        <p id="confirm-dialog-body">{copy.body}</p>
        {hasUnresolvedGaps(pending.request) ? (
          <p className="bs-confirm-dialog__warning" role="note">
            <AppIcon icon={InformationCircleIcon} size={15} />
            <span>
              Not every acceptance criterion is verified. Merging now accepts the
              reported gaps.
            </span>
          </p>
        ) : null}
        <div className="bs-confirm-dialog__actions">
          <button
            className="bs-button bs-button--secondary"
            type="button"
            onClick={() => onResolve(false)}
          >
            {copy.dismissLabel}
          </button>
          <button
            ref={confirmRef}
            className="bs-button bs-button--primary bs-confirm-dialog__confirm"
            type="submit"
          >
            {copy.confirmLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
