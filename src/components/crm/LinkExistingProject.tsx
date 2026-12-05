"use client";

import { useActionState, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { linkProjectDealAction } from "@/app/actions/projects";
import { SubmitButton } from "@/components/SubmitButton";
import { ErrorNote } from "@/components/ui";

interface ProjectOption {
  id: string;
  name: string;
  status: string;
  /** Deals already on it. */
  deals: { id: string; name: string; closeDate: string | null }[];
  /** Filed under no account yet: linking the deal files it under this one. */
  unfiled: boolean;
}

/**
 * "Link existing" beside a deal's Add button: put the deal on a project that
 * already exists. For an engagement billed as a deal a month, where
 * February's deal belongs on the project January's deal started, not on a
 * new one.
 */
export function LinkExistingProject({
  dealId,
  clientName,
  projects,
}: {
  dealId: string;
  clientName: string;
  projects: ProjectOption[];
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState("");
  const [state, action] = useActionState(linkProjectDealAction, {});

  useEffect(() => {
    if (state.ok) setOpen(false);
  }, [state]);

  const chosen = projects.find((p) => p.id === picked) ?? null;

  const filed = projects.filter((p) => !p.unfiled);
  const unfiled = projects.filter((p) => p.unfiled);

  const label = (p: ProjectOption) =>
    p.name +
    (p.status === "ACTIVE" ? "" : ` · ${p.status.toLowerCase().replace("_", " ")}`) +
    (p.deals.length > 0
      ? ` · ${p.deals.length} ${p.deals.length === 1 ? "deal" : "deals"} already`
      : "") +
    (p.unfiled ? " · no account" : "");

  return (
    <>
      <button
        type="button"
        className="btn-secondary btn-sm"
        onClick={() => {
          setPicked("");
          setOpen(true);
        }}
      >
        Link existing
      </button>

      {/* Portalled, so the dialog's form never sits inside the card's
          markup. Only ever open after a click, so never on the server. */}
      {open
        ? createPortal(
            <div
              className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-ink-900/40 p-4 text-left sm:p-8"
              onKeyDown={(e) => {
                if (e.key === "Escape") setOpen(false);
              }}
            >
              <div
                className="card w-full max-w-lg p-5"
                role="dialog"
                aria-label="Link an existing project"
              >
                <div className="mb-1 flex items-center justify-between">
                  <h2 className="text-base font-semibold text-ink-900">
                    Link an existing project
                  </h2>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => setOpen(false)}
                    aria-label="Close"
                  >
                    ×
                  </button>
                </div>
                <p className="mb-4 text-sm text-ink-500">
                  {clientName}&apos;s projects, and projects not filed under any account yet.
                  A project can carry several deals, for example one engagement billed as a
                  deal a month.
                </p>

                <form action={action} className="space-y-4">
                  <input type="hidden" name="dealId" value={dealId} />
                  {projects.length === 0 ? (
                    <p className="text-sm text-ink-500">
                      {clientName} has no projects yet. If the project is filed under a
                      different (or duplicate) account, change its client in the
                      project&apos;s Settings first, or use Add to start a new one.
                    </p>
                  ) : (
                    <div>
                      <label className="label" htmlFor="link-project">
                        Project
                      </label>
                      <select
                        id="link-project"
                        name="projectId"
                        value={picked}
                        onChange={(e) => setPicked(e.target.value)}
                        className="input"
                        autoFocus
                      >
                        <option value="">Pick a project…</option>
                        {filed.length > 0 ? (
                          <optgroup label={clientName}>
                            {filed.map((p) => (
                              <option key={p.id} value={p.id}>
                                {label(p)}
                              </option>
                            ))}
                          </optgroup>
                        ) : null}
                        {unfiled.length > 0 ? (
                          <optgroup label="No account yet">
                            {unfiled.map((p) => (
                              <option key={p.id} value={p.id}>
                                {label(p)}
                              </option>
                            ))}
                          </optgroup>
                        ) : null}
                      </select>
                      <p className="mt-1 text-xs text-ink-500">
                        Not listed? It may be filed under a duplicate of {clientName}: change
                        its client in the project&apos;s Settings first.
                      </p>
                      {chosen ? <ProjectCallout project={chosen} clientName={clientName} /> : null}
                    </div>
                  )}

                  <ErrorNote message={state.error} />

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setOpen(false)}
                    >
                      Cancel
                    </button>
                    <SubmitButton pendingLabel="Linking…" disabled={projects.length === 0}>
                      Link
                    </SubmitButton>
                  </div>
                </form>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/**
 * What linking to the picked project will mean, said before the click: the
 * deals it already carries (whose budget and hours this deal will then
 * share), and whether it gets filed under this account.
 */
function ProjectCallout({
  project,
  clientName,
}: {
  project: ProjectOption;
  clientName: string;
}) {
  const notes: React.ReactNode[] = [];
  if (project.deals.length > 0) {
    notes.push(
      <div key="deals">
        <p>
          Already linked to {project.deals.length}{" "}
          {project.deals.length === 1 ? "deal" : "deals"}:
        </p>
        <ul className="ml-4 list-disc">
          {project.deals.map((d) => (
            <li key={d.id}>
              <a
                href={`/crm/deals/${d.id}`}
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                {d.name}
              </a>
              {d.closeDate ? ` · ${d.closeDate}` : ""}
            </li>
          ))}
        </ul>
        <p className="mt-1">
          This deal will be added alongside {project.deals.length === 1 ? "it" : "them"}, and
          the project&apos;s hours and budget will be shared across all of them.
        </p>
      </div>,
    );
  }
  if (project.unfiled) {
    notes.push(
      <p key="unfiled">
        This project isn&apos;t filed under any account yet. Linking files it under{" "}
        {clientName}.
      </p>,
    );
  }
  if (notes.length === 0) {
    return (
      <p className="mt-2 text-xs text-ink-500">
        No other deal is linked to this project yet.
      </p>
    );
  }
  return (
    <div
      role="status"
      className="mt-2 space-y-2 rounded-lg border border-warn-500/30 bg-warn-50 px-3 py-2 text-xs text-warn-700"
    >
      {notes}
    </div>
  );
}
