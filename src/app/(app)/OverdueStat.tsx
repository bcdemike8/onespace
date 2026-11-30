"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

export interface OverdueProject {
  id: string;
  name: string;
  clientName: string | null;
  tasks: { id: string; name: string; daysOverdue: number }[];
}

const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);

/**
 * The "Overdue tasks" card on My Work, which opens downward into the same
 * number broken out by project.
 *
 * A bare "61" said there was a problem and nothing about where. The breakdown
 * lives inside the card, closed by default and scrolling once it's long, so
 * the page reads the same as before until somebody asks. Each project opens
 * again to its own overdue tasks, oldest first.
 *
 * Collapsing it has to be as obvious as opening it: a labelled Collapse
 * button at the top and again at the foot of the list (so nobody scrolls back
 * up to find it), and a click anywhere outside the card or Escape closes it
 * too.
 */
export function OverdueStat({ projects }: { projects: OverdueProject[] }) {
  const count = projects.reduce((sum, p) => sum + p.tasks.length, 0);
  const [open, setOpen] = useState(false);
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (card.current && !card.current.contains(e.target as Node))
        setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={card} className="card p-4">
      <div className="text-xs font-medium uppercase tracking-wide text-ink-500">
        Overdue tasks
      </div>
      <div
        className={`mt-1 text-2xl font-semibold tnum ${
          count > 0 ? "text-bad-700" : "text-good-700"
        }`}
      >
        {count}
      </div>

      {count === 0 ? (
        <div className="mt-1 text-xs text-ink-500">
          Nothing behind schedule.
        </div>
      ) : (
        <>
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-ink-500">
            <span>Needs attention</span>
            <button
              type="button"
              aria-expanded={open}
              aria-controls="overdue-by-project"
              onClick={() => setOpen((o) => !o)}
              className={
                open
                  ? "btn-secondary btn-sm"
                  : "font-medium text-brand-700 hover:underline"
              }
            >
              {open ? "Collapse ▴" : `See by project (${projects.length}) ▾`}
            </button>
          </div>

          {open ? (
            <div id="overdue-by-project">
              <ul className="mt-3 max-h-72 divide-y divide-ink-100 overflow-y-auto border-t border-ink-100">
                {projects.map((p) => (
                  <li key={p.id}>
                    <details className="group/project">
                      <summary className="flex cursor-pointer list-none items-baseline gap-2 py-2 pr-1 text-sm hover:text-brand-700 [&::-webkit-details-marker]:hidden">
                        <span
                          aria-hidden
                          className="inline-block w-2.5 shrink-0 text-[10px] text-ink-400 transition-transform group-open/project:rotate-90"
                        >
                          ▸
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className="block truncate font-medium text-ink-900"
                            title={p.name}
                          >
                            {p.name}
                          </span>
                          {p.clientName ? (
                            <span className="block truncate text-xs text-ink-500">
                              {p.clientName}
                            </span>
                          ) : null}
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="block text-sm font-semibold text-bad-700 tnum">
                            {p.tasks.length}
                          </span>
                          <span className="block text-[11px] text-ink-500">
                            oldest {days(p.tasks[0].daysOverdue)}
                          </span>
                        </span>
                      </summary>

                      <ul className="mb-2 ml-4 space-y-1 border-l border-ink-200 pl-3">
                        {p.tasks.map((t) => (
                          <li
                            key={t.id}
                            className="flex items-baseline gap-2 text-xs"
                          >
                            <span
                              className="min-w-0 flex-1 truncate text-ink-700"
                              title={t.name}
                            >
                              {t.name}
                            </span>
                            <span className="shrink-0 text-bad-700 tnum">
                              {days(t.daysOverdue)}
                            </span>
                          </li>
                        ))}
                        <li>
                          <Link
                            href={`/projects/${p.id}`}
                            className="text-xs font-medium text-brand-700 hover:underline"
                          >
                            Open project →
                          </Link>
                        </li>
                      </ul>
                    </details>
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between gap-2 border-t border-ink-100 pt-2 text-[11px] text-ink-400">
                <span>Click outside or press Esc to close</span>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="btn-ghost btn-sm"
                >
                  Collapse ▴
                </button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
