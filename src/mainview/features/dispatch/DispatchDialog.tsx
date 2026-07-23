import {
  Cancel01Icon,
  Rocket01Icon,
} from "@hugeicons/core-free-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ExecutionModelOption, WorkPackage } from "../../../shared/contracts";
import { AppIcon } from "../../shared/ui";

const DEFAULT_EXECUTION_MODEL_PREFIX = "gpt-5.6";
const DEFAULT_REASONING_EFFORT = "high";

interface DispatchDialogProps {
  busy: boolean;
  error: string | null;
  loading: boolean;
  models: ExecutionModelOption[];
  onClose: () => void;
  onConfirm: (model: string, reasoningEffort: string) => Promise<void>;
  onReload: () => void;
  workPackage: WorkPackage;
}

function effortLabel(value: string): string {
  return value
    .replaceAll("_", " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function defaultExecutionModel(
  models: ExecutionModelOption[],
): ExecutionModelOption | null {
  return models.find(
    (option) =>
      option.isDefault && option.model.startsWith(DEFAULT_EXECUTION_MODEL_PREFIX),
  ) ?? models.find(
    (option) => option.model.startsWith(DEFAULT_EXECUTION_MODEL_PREFIX),
  ) ?? models.find((option) => option.isDefault) ?? models[0] ?? null;
}

function defaultReasoningEffort(model: ExecutionModelOption | null): string {
  if (!model) {
    return "";
  }
  return model.supportedReasoningEfforts.some(
    (option) => option.reasoningEffort === DEFAULT_REASONING_EFFORT,
  )
    ? DEFAULT_REASONING_EFFORT
    : model.defaultReasoningEffort;
}

export function DispatchDialog({
  busy,
  error,
  loading,
  models,
  onClose,
  onConfirm,
  onReload,
  workPackage,
}: DispatchDialogProps) {
  const initialModel = defaultExecutionModel(models);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const modelFocusPendingRef = useRef(true);
  const modelSelectRef = useRef<HTMLSelectElement>(null);
  const [model, setModel] = useState(() => initialModel?.model ?? "");
  const [reasoningEffort, setReasoningEffort] = useState(
    () => defaultReasoningEffort(initialModel),
  );
  const selectedModel = useMemo(
    () => models.find((option) => option.model === model) ?? null,
    [model, models],
  );
  const selectedEffort = selectedModel?.supportedReasoningEfforts.find(
    (option) => option.reasoningEffort === reasoningEffort,
  ) ?? null;

  useEffect(() => {
    if (loading || error || selectedModel) {
      return;
    }
    const nextModel = defaultExecutionModel(models);
    setModel(nextModel?.model ?? "");
    setReasoningEffort(defaultReasoningEffort(nextModel));
  }, [error, loading, models, selectedModel]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    dialog.showModal();
    window.requestAnimationFrame(() => modelSelectRef.current?.focus());
    return () => {
      if (dialog.open) {
        dialog.close();
      }
    };
  }, []);

  useEffect(() => {
    if (
      modelFocusPendingRef.current &&
      !loading &&
      !error &&
      models.length > 0
    ) {
      modelFocusPendingRef.current = false;
      modelSelectRef.current?.focus();
    }
  }, [error, loading, models.length]);

  return (
    <dialog
      ref={dialogRef}
      className="bs-dispatch-dialog"
      aria-labelledby="dispatch-dialog-title"
      aria-describedby="dispatch-dialog-description"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) {
          onClose();
        }
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <form
        className="bs-dispatch-dialog__surface"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && selectedModel && selectedEffort) {
            void onConfirm(model, reasoningEffort);
          }
        }}
      >
        <header className="bs-dispatch-dialog__header">
          <div>
            <span>Dispatch package</span>
            <h2 id="dispatch-dialog-title">{workPackage.title}</h2>
          </div>
          <button
            className="bs-icon-button"
            type="button"
            aria-label="Close dispatch dialog"
            title="Close"
            disabled={busy}
            onClick={onClose}
          >
            <AppIcon icon={Cancel01Icon} />
          </button>
        </header>

        <p id="dispatch-dialog-description" className="bs-dispatch-dialog__intro">
          Choose the Codex model and reasoning effort that will implement this package.
          Planning and review continue to use GPT-5.3-Codex-Spark.
        </p>

        {error ? (
          <div className="bs-dispatch-dialog__error" role="alert">
            <span>{error}</span>
            <button type="button" disabled={loading || busy} onClick={onReload}>
              Retry
            </button>
          </div>
        ) : null}

        <div className="bs-dispatch-dialog__fields">
          <label>
            <span>Model</span>
            <select
              ref={modelSelectRef}
              value={model}
              disabled={loading || busy || Boolean(error)}
              onChange={(event) => {
                const nextModelValue = event.currentTarget.value;
                const nextModel = models.find(
                  (option) => option.model === nextModelValue,
                ) ?? null;
                setModel(nextModelValue);
                setReasoningEffort(defaultReasoningEffort(nextModel));
              }}
            >
              <option value="">{loading ? "Loading models…" : "Choose a model"}</option>
              {models.map((option) => (
                <option key={option.id} value={option.model}>
                  {option.displayName}{option.isDefault ? " · Default" : ""}
                </option>
              ))}
            </select>
            <small>
              {selectedModel?.description ?? "Models are loaded from your current Codex account."}
            </small>
          </label>

          <label>
            <span>Reasoning effort</span>
            <select
              value={reasoningEffort}
              disabled={!selectedModel || busy}
              onChange={(event) => setReasoningEffort(event.currentTarget.value)}
            >
              <option value="">Choose an effort</option>
              {selectedModel?.supportedReasoningEfforts.map((option) => (
                <option key={option.reasoningEffort} value={option.reasoningEffort}>
                  {effortLabel(option.reasoningEffort)}
                  {option.reasoningEffort === defaultReasoningEffort(selectedModel)
                    ? " · Default"
                    : ""}
                </option>
              ))}
            </select>
            <small>
              {selectedEffort?.description ??
                "Higher effort can improve difficult changes but may take longer."}
            </small>
          </label>
        </div>

        <footer className="bs-dispatch-dialog__footer">
          <p>
            BacklogSmith creates an isolated worktree. Nothing is pushed or merged
            automatically.
          </p>
          <div>
            <button
              className="bs-button bs-button--secondary"
              type="button"
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              className="bs-button bs-button--primary"
              type="submit"
              disabled={busy || !selectedModel || !selectedEffort}
            >
              <AppIcon icon={Rocket01Icon} />
              {busy ? "Creating worktree…" : "Dispatch"}
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
