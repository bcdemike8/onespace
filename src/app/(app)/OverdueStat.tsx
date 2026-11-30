import Link from "next/link";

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
 * Plain <details>, so it works before any JavaScript has loaded.
 */
export function OverdueStat({ projects }: { projects: OverdueProject[] }) {
  const count = projects.reduce((sum, p) => sum + p.tasks.length, 0);

  return (
    <div className="card p-4">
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
        <div className="mt-1 text-xs text-ink-500">Nothing behind schedule.</div>
      ) : (
        <details className="group mt-1">
          <summary className="w-fit cursor-pointer list-none rounded text-xs outline-none focus-visible:ring-2 focus-visible:ring-brand-200 text-ink-500 hover:text-brand-700 [&::-webkit-details-marker]:hidden">
            Needs attention ·{" "}
            <span className="font-medium text-brand-700">
              <span className="group-open:hidden">
                See by project ({projects.length}) ▾
              </span>
              <span className="hidden group-open:inline">Hide ▴</span>
            </span>
          </summary>

          <ul className="mt-3 max-h-72 divide-y divide-ink-100 overflow-y-auto border-t border-ink-100">
            {projects.map((p) => (
              <li key={p.id}>
                <details className="group/project">
                  <summary className="flex cursor-pointer list-none items-baseline gap-2 rounded py-2 pr-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-brand-200 hover:text-brand-700 [&::-webkit-details-marker]:hidden">
                    <span
                      aria-hidden
                      className="inline-block w-2.5 shrink-0 text-[10px] text-ink-400 transition-transform group-open/project:rotate-90"
                    >
                      ▸
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-ink-900" title={p.name}>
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
                      <li key={t.id} className="flex items-baseline gap-2 text-xs">
                        <span className="min-w-0 flex-1 truncate text-ink-700" title={t.name}>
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
        </details>
      )}
    </div>
  );
}
