"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { linkProjectDealAction } from "@/app/actions/projects";
import { SubmitButton } from "@/components/SubmitButton";
import { ErrorNote } from "@/components/ui";
import { dealsToOffer, type DealChoice } from "@/lib/crm/project-deal";
import { STAGE_LABEL } from "@/lib/crm/view";

/**
 * The deal in a project's header: a link to it, with "change" beside it, or
 * "Link a deal" when there's none. For projects started before the deal was
 * linked, or linked to the wrong one.
 */
export function ProjectDealLink({
  projectId,
  clientId,
  clientName,
  current,
  deals,
  today,
}: {
  projectId: string;
  clientId: string | null;
  clientName: string | null;
  current: { id: string; name: string } | null;
  /** Deals that could be linked: unlinked, not lost, this client's if any. */
  deals: DealChoice[];
  today: string;
}) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(linkProjectDealAction, {});

  useEffect(() => {
    if (state.ok) setOpen(false);
  }, [state]);

  const offered = dealsToOffer(deals, clientId ?? "", today);

  return (
    <span>
      ·{" "}
      {current ? (
        <>
          Deal:{" "}
          <Link href={`/crm/deals/${current.id}`} className="text-brand-700 hover:underline">
            {current.name}
          </Link>{" "}
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="text-xs text-ink-400 underline decoration-dotted underline-offset-2 hover:text-ink-700"
          >
            change
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="text-brand-700 underline decoration-dotted underline-offset-2 hover:text-brand-800"
        >
          Link a deal
        </button>
      )}

      {/* Portalled: the header line this sits in is a <p>, which can't hold
          a dialog or a form. Only ever open after a click, so never on the
          server. */}
      {open ? createPortal(
        <div
          className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-ink-900/40 p-4 text-left sm:p-8"
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false);
          }}
        >
          <div className="card w-full max-w-lg p-5" role="dialog" aria-label="Link a deal">
            <div className="mb-1 flex items-center justify-between">
              <h2 className="text-base font-semibold text-ink-900">
                {current ? "Change deal" : "Link a deal"}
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
              {clientName
                ? `${clientName}'s open and won deals that don't have a project yet.`
                : "Open deals and deals won in the last six months that don't have a project yet. Linking one files this project under that deal's account."}
            </p>

            <form action={action} className="space-y-4">
              <input type="hidden" name="projectId" value={projectId} />
              <div>
                <label className="label" htmlFor="link-deal">
                  Deal
                </label>
                <select
                  id="link-deal"
                  name="dealId"
                  defaultValue={current?.id ?? ""}
                  className="input"
                  autoFocus
                >
                  {current ? (
                    <option value={current.id}>{current.name} (linked now)</option>
                  ) : (
                    <option value="">Pick a deal…</option>
                  )}
                  {offered.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                      {clientId ? "" : ` — ${d.clientName}`}
                      {` · ${STAGE_LABEL[d.stage]}`}
                      {d.closeDate ? ` · ${d.closeDate}` : ""}
                    </option>
                  ))}
                  {current ? <option value="">No deal — unlink it</option> : null}
                </select>
                {offered.length === 0 ? (
                  <p className="mt-1 text-xs text-ink-500">
                    {clientName
                      ? `${clientName} has no other open or won deal without a project. If the deal is on a different account, change the project's client in Settings first.`
                      : "No open or recently won deal without a project."}
                  </p>
                ) : null}
              </div>

              <ErrorNote message={state.error} />

              <div className="flex justify-end gap-2">
                <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
                  Cancel
                </button>
                <SubmitButton pendingLabel="Saving…">Save</SubmitButton>
              </div>
            </form>
          </div>
        </div>,
        document.body,
      ) : null}
    </span>
  );
}
