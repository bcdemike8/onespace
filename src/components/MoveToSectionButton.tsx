"use client";

import { useEffect, useRef, useState } from "react";
import { moveTaskToSectionAction } from "@/app/actions/tasks";

/**
 * "Move to…" on a task row: a short menu of the project's sections, one
 * click to put the task (and its subtasks) at the bottom of another one.
 *
 * The menu is positioned against the viewport rather than the row, because
 * each section is a card that clips its overflow - a menu opened from the
 * last task in a section would otherwise be cut off at the card's edge.
 */
export function MoveToSectionButton({
  taskId,
  taskName,
  sectionId,
  sections,
}: {
  taskId: string;
  taskName: string;
  /** The section it's in now, or "" for the unsectioned "Tasks" list. */
  sectionId: string;
  sections: { id: string; name: string }[];
}) {
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const open = at !== null;

  useEffect(() => {
    if (!open) return;
    const close = () => setAt(null);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || buttonRef.current?.contains(t)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        close();
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const toggle = () => {
    if (open) return setAt(null);
    const r = buttonRef.current?.getBoundingClientRect();
    if (!r) return;
    setAt({ top: r.bottom + 4, right: window.innerWidth - r.right });
  };

  const options = [{ id: "", name: "Tasks (no section)" }, ...sections];

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        className="btn-secondary btn-sm"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Move ${taskName} to another section`}
        title="Move to another section"
      >
        Move to… ▾
      </button>

      {at ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Move ${taskName} to`}
          style={{ top: at.top, right: at.right }}
          className="fixed z-50 w-56 overflow-hidden rounded-lg border border-ink-200 bg-white py-1 text-sm shadow-lg"
        >
          <div className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-ink-500">
            Move to section
          </div>
          {/* One form per option, the section in a hidden field: the menu
              closes as it submits, and a clicked button's own name/value
              doesn't survive that. */}
          {options.map((s) => {
            const here = s.id === sectionId;
            return (
              <form
                key={s.id || "none"}
                action={moveTaskToSectionAction}
                onSubmit={() => setAt(null)}
              >
                <input type="hidden" name="id" value={taskId} />
                <input type="hidden" name="sectionId" value={s.id} />
                <button
                  type="submit"
                  role="menuitem"
                  disabled={here}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left ${
                    here
                      ? "cursor-default text-ink-400"
                      : "text-ink-800 hover:bg-ink-50 focus:bg-ink-50 focus:outline-none"
                  }`}
                >
                  <span className="truncate">{s.name}</span>
                  {here ? <span className="shrink-0 text-xs">current</span> : null}
                </button>
              </form>
            );
          })}
        </div>
      ) : null}
    </>
  );
}
