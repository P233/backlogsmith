import { useEffect, useMemo, useRef, useState } from "react";

export interface PaletteCommand {
  group?: string;
  hint?: string;
  id: string;
  run: () => void;
  title: string;
}

interface CommandPaletteProps {
  commands: PaletteCommand[];
  onClose: () => void;
  open: boolean;
}

export function CommandPalette({ commands, onClose, open }: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) {
      return commands;
    }
    return commands.filter((command) =>
      `${command.title} ${command.hint ?? ""} ${command.group ?? ""}`
        .toLowerCase()
        .includes(needle),
    );
  }, [commands, query]);

  // Track the highlighted command by id so a live-updating command list cannot
  // silently move the selection out from under the keyboard cursor.
  const activeIndex = useMemo(() => {
    if (filtered.length === 0) {
      return 0;
    }
    const found = filtered.findIndex((command) => command.id === activeId);
    return found >= 0 ? found : 0;
  }, [activeId, filtered]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open && !dialog.open) {
      dialog.showModal();
      setQuery("");
      setActiveId(null);
      window.requestAnimationFrame(() => inputRef.current?.focus());
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    setActiveId(null);
  }, [query]);

  useEffect(() => {
    const active = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (!open) {
    return null;
  }

  const runCommand = (command: PaletteCommand | undefined) => {
    if (!command) {
      return;
    }
    onClose();
    command.run();
  };

  return (
    <dialog
      ref={dialogRef}
      className="bs-palette"
      aria-label="Command palette"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="bs-palette__surface">
        <input
          ref={inputRef}
          className="bs-palette__input"
          type="text"
          role="combobox"
          placeholder="Search commands…"
          value={query}
          aria-label="Search commands"
          aria-controls="palette-list"
          aria-expanded="true"
          aria-activedescendant={
            filtered.length > 0 ? `palette-option-${activeIndex}` : undefined
          }
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              const next = Math.min(activeIndex + 1, filtered.length - 1);
              setActiveId(filtered[next]?.id ?? null);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              const previous = Math.max(activeIndex - 1, 0);
              setActiveId(filtered[previous]?.id ?? null);
            } else if (event.key === "Enter") {
              event.preventDefault();
              runCommand(filtered[activeIndex]);
            }
          }}
        />
        <ul className="bs-palette__list" id="palette-list" ref={listRef} role="listbox">
          {filtered.length === 0 ? (
            <li className="bs-palette__empty">No matching commands</li>
          ) : (
            filtered.map((command, index) => (
              <li key={command.id}>
                <button
                  className="bs-palette__item"
                  id={`palette-option-${index}`}
                  type="button"
                  data-active={index === activeIndex}
                  role="option"
                  aria-selected={index === activeIndex}
                  onMouseMove={() => setActiveId(command.id)}
                  onClick={() => runCommand(command)}
                >
                  <span className="bs-palette__item-title">{command.title}</span>
                  {command.hint ? (
                    <span className="bs-palette__item-hint">{command.hint}</span>
                  ) : null}
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </dialog>
  );
}
