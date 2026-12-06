"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { linkProjectDealAction, unlinkProjectDealAction } from "@/app/actions/projects";
import { SubmitButton } from "@/components/SubmitButton";
import { ErrorNote } from "@/components/ui";
import { dealsToOffer, type DealChoice } from "@/lib/crm/project-deal";
import { STAGE_LABEL } from "@/lib/crm/view";

interface LinkedDeal {
  id: string;
  name: string;
  closeDate: string | null; // YYYY-MM-DD
}

/**
 * The deals in a project's header: a link to each, with "change" beside
 * them, or "Link a deal" when there's none. A project can carry several -
 * one engagement is often billed as a deal a month - so the dialog adds
 * deals and unlinks them one at a time rather than swapping one for another.
 */
export function ProjectDealLink({
  projectId,
  clientId,
  clientName,
  linked,
  deals,
  elsewhere,
  today,
  separator = true,
}: {
  projectId: string;
  clientId: string | null;
  clientName: string | null;
  linked: LinkedDeal[];
  /** Deals that could be linked: unlinked, not lost, this client's if any. */
  deals: DealChoice[];
  /** This client's deals that are already on a different project. */
  elsewhere: { id: string; name: string; projectId: string; projectName: string }[];
  today: string;
  /** The "·" that sets it apart in the project header; off in a table cell. */
  separator?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [linkState, linkAction] = useActionState(linkProjectDealAction, {});
  const [unlinkState, unlinkAction] = useActionState(unlinkProjectDealAction, {});
  const addForm = useRef<HTMLFormElement>(null);

  // Stay open after linking one, so a run of monthly deals can be added in a
  // row; just clear the picker.
  useEffect(() => {
    if (linkState.ok) addForm.current?.reset();
  }, [linkState]);

  const offered = dealsToOffer(deals, clientId ?? "", today);
  const shown = linked.slice(0, 3);
  const more = linked.length - shown.length;

  return (
    <span>
      {separator ? "· " : null}
      {linked.length > 0 ? (
        <>
          {linked.length === 1 ? "Deal" : "Deals"}:{" "}
          {shown.map((d, i) => (
            <span key={d.id}>
              {i > 0 ? ", " : ""}
              <Link href={`/crm/deals/${d.id}`} className="text-brand-700 hover:underline">
                {d.name}
              </Link>
            </span>
          ))}
          {more > 0 ? ` +${more} more` : ""}{" "}
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="text-xs text-ink-400 underline decoration-dotted underline-offset-2 hover:text-ink-700"
          >
            {linked.length === 1 ? "change / add" : "manage"}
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
          <div className="card w-full max-w-lg p-5" role="dialog" aria-label="Deals">
            <div className="mb-1 flex items-center justify-between">
              <h2 className="text-base font-semibold text-ink-900">
                {linked.length > 0 ? "Deals on this project" : "Link a deal"}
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
              A project can carry several deals, for example one engagement billed as a
              deal a month.
            </p>

            {linked.length > 0 ? (
              <ul className="mb-4 divide-y divide-ink-100 rounded border border-ink-100">
                {linked.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span className="min-w-0">
                      <Link
                        href={`/crm/deals/${d.id}`}
                        className="text-brand-700 hover:underline"
                      >
                        {d.name}
                      </Link>
                      {d.closeDate ? (
                        <span className="text-xs text-ink-400"> · {d.closeDate}</span>
                      ) : null}
                    </span>
                    <form action={unlinkAction}>
                      <input type="hidden" name="projectId" value={projectId} />
                      <input type="hidden" name="dealId" value={d.id} />
                      <SubmitButton className="btn-ghost btn-sm" pendingLabel="Unlinking…">
                        Unlink
                      </SubmitButton>
                    </form>
                  </li>
                ))}
              </ul>
            ) : null}
            <ErrorNote message={unlinkState.error} />

            <form ref={addForm} action={linkAction} className="space-y-4">
              <input type="hidden" name="projectId" value={projectId} />
              <div>
                <label className="label" htmlFor="link-deal">
                  {linked.length > 0 ? "Add another deal" : "Deal"}
                </label>
                <select id="link-deal" name="dealId" defaultValue="" className="input" autoFocus>
                  <option value="">Pick a deal…</option>
                  {offered.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                      {clientId ? "" : ` — ${d.clientName}`}
                      {` · ${STAGE_LABEL[d.stage]}`}
                      {d.closeDate ? ` · ${d.closeDate}` : ""}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-ink-500">
                  {offered.length === 0
                    ? clientName
                      ? `${clientName} has no other open or won deal without a project. If the deal is on a different account, change the project's client in Settings first.`
                      : "No open or recently won deal without a project."
                    : clientName
                      ? `${clientName}'s open and won deals that don't have a project yet.`
                      : "Open deals and deals won in the last six months that don't have a project yet. Linking one files this project under that deal's account."}
                </p>
              </div>

              {elsewhere.length > 0 ? (
                <div className="rounded-lg border border-warn-500/30 bg-warn-50 px-3 py-2 text-xs text-warn-700">
                  <p>
                    Already on a different project (a deal can be on only one project, so
                    these can&apos;t be linked here):
                  </p>
                  <ul className="ml-4 mt-1 list-disc">
                    {elsewhere.map((d) => (
                      <li key={d.id}>
                        <Link href={`/crm/deals/${d.id}`} className="underline">
                          {d.name}
                        </Link>{" "}
                        → on{" "}
                        <Link href={`/projects/${d.projectId}`} className="underline">
                          {d.projectName}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <ErrorNote message={linkState.error} />

              <div className="flex justify-end gap-2">
                <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
                  Done
                </button>
                <SubmitButton pendingLabel="Linking…" disabled={offered.length === 0}>
                  Link deal
                </SubmitButton>
              </div>
            </form>
          </div>
        </div>,
        document.body,
      ) : null}
    </span>
  );
}
