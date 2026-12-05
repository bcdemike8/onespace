"use client";

import { useActionState, useState } from "react";
import { linkProjectDealAction } from "@/app/actions/projects";
import { SubmitButton } from "@/components/SubmitButton";
import { ErrorNote } from "@/components/ui";

/**
 * On a deal with no project: put it on a project that already exists. For
 * an engagement billed as a deal a month, where February's deal belongs on
 * the project January's deal started, not on a new one.
 */
export function LinkExistingProject({
  dealId,
  clientName,
  projects,
}: {
  dealId: string;
  clientName: string;
  /** This account's projects, most recent first, with the deals already on them. */
  projects: { id: string; name: string; status: string; dealCount: number }[];
}) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(linkProjectDealAction, {});

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-2 text-xs text-brand-700 underline decoration-dotted underline-offset-2 hover:text-brand-800"
      >
        Or link an existing project
      </button>
    );
  }

  return (
    <form action={action} className="mt-2 space-y-2">
      <input type="hidden" name="dealId" value={dealId} />
      {projects.length === 0 ? (
        <p className="text-xs text-ink-500">{clientName} has no projects yet.</p>
      ) : (
        <select name="projectId" defaultValue="" className="input" aria-label="Project">
          <option value="">Pick a project…</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.status === "ACTIVE" ? "" : ` · ${p.status.toLowerCase().replace("_", " ")}`}
              {p.dealCount > 0
                ? ` · ${p.dealCount} ${p.dealCount === 1 ? "deal" : "deals"} already`
                : ""}
            </option>
          ))}
        </select>
      )}
      <ErrorNote message={state.error} />
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost btn-sm" onClick={() => setOpen(false)}>
          Cancel
        </button>
        <SubmitButton
          className="btn-secondary btn-sm"
          pendingLabel="Linking…"
          disabled={projects.length === 0}
        >
          Link
        </SubmitButton>
      </div>
    </form>
  );
}
