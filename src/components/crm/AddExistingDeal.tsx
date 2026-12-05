"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import {
  moveDealToAccountAction,
  searchDealsAction,
  type DealSearchHit,
} from "@/app/actions/crm-records";
import { SubmitButton } from "@/components/SubmitButton";
import { ErrorNote } from "@/components/ui";
import { STAGE_LABEL, money } from "@/lib/crm/view";

/**
 * "Add existing" on an account's Deals card: search every deal, on any
 * account, and move one onto this account. For cleaning up duplicate
 * accounts by hand - the deal that landed on "Acme Inc" belongs on "Acme".
 */
export function AddExistingDeal({
  clientId,
  clientName,
}: {
  clientId: string;
  clientName: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<DealSearchHit[] | null>(null);
  const [searching, startSearch] = useTransition();
  const [moved, setMoved] = useState<string[]>([]);
  /** The deal whose "Move here" was clicked, waiting on Confirm. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [state, action] = useActionState(moveDealToAccountAction, {});
  const lastMove = useRef<string[] | null>(null);

  // Search as they type, a beat after they stop.
  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < 2) {
      setHits(null);
      return;
    }
    const timer = setTimeout(() => {
      startSearch(async () => {
        setHits(await searchDealsAction(clientId, q));
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [query, open, clientId]);

  // After a move, mark it in the list so several can be moved in a row.
  useEffect(() => {
    if (state.ok && lastMove.current) {
      // The project's other deals moved too: mark them, if they're listed.
      const ids = lastMove.current;
      setMoved((m) => [...m, ...ids.filter((id) => !m.includes(id))]);
      setConfirming(null);
      lastMove.current = null;
    }
  }, [state]);

  const close = () => {
    setOpen(false);
    setQuery("");
    setHits(null);
    setMoved([]);
    setConfirming(null);
  };

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(true)}>
        Add existing
      </button>

      {open
        ? createPortal(
            <div
              className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-ink-900/40 p-4 text-left sm:p-8"
              onKeyDown={(e) => {
                if (e.key === "Escape") close();
              }}
            >
              <div
                className="card w-full max-w-2xl p-5"
                role="dialog"
                aria-label="Add an existing deal"
              >
                <div className="mb-1 flex items-center justify-between">
                  <h2 className="text-base font-semibold text-ink-900">
                    Move a deal to {clientName}
                  </h2>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={close}
                    aria-label="Close"
                  >
                    ×
                  </button>
                </div>
                <p className="mb-4 text-sm text-ink-500">
                  Searches every deal on every account, by deal name or account name. A deal
                  on a project brings the project and the project&apos;s other deals with it,
                  so they stay on one account. Contacts don&apos;t move.
                </p>

                <input
                  type="search"
                  className="input"
                  placeholder="Search deals or accounts…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  autoFocus
                  aria-label="Search deals"
                />

                <ErrorNote message={state.error} />

                <div className="mt-3 max-h-[60vh] overflow-y-auto">
                  {query.trim().length < 2 ? (
                    <p className="text-sm text-ink-400">Type at least two letters.</p>
                  ) : hits === null || (searching && hits.length === 0) ? (
                    <p className="text-sm text-ink-400">Searching…</p>
                  ) : hits.length === 0 ? (
                    <p className="text-sm text-ink-400">
                      No deal on another account matches &ldquo;{query.trim()}&rdquo;.
                    </p>
                  ) : (
                    <ul className="divide-y divide-ink-100">
                      {hits.map((d) => {
                        const done = moved.includes(d.id);
                        return (
                          <li key={d.id} className="flex items-start justify-between gap-3 py-2">
                            <div className="min-w-0 text-sm">
                              <a
                                href={`/crm/deals/${d.id}`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-ink-900 underline decoration-ink-200 hover:decoration-ink-500"
                              >
                                {d.name}
                              </a>
                              <p className="text-xs text-ink-500">
                                {done ? (
                                  <span className="text-brand-700">Moved to {clientName}</span>
                                ) : (
                                  <>On {d.clientName}</>
                                )}
                                {` · ${STAGE_LABEL[d.stage as keyof typeof STAGE_LABEL] ?? d.stage}`}
                                {d.amount !== null ? ` · ${money(d.amount)}` : ""}
                                {d.closeDate ? ` · ${d.closeDate}` : ""}
                              </p>
                              {d.project ? (
                                <p className="text-xs text-warn-700">
                                  On the project &ldquo;{d.project.name}&rdquo;
                                  {d.project.otherDeals.length > 0
                                    ? ` with ${d.project.otherDeals.length} other ${
                                        d.project.otherDeals.length === 1 ? "deal" : "deals"
                                      }`
                                    : ""}
                                </p>
                              ) : null}
                              {confirming === d.id && !done ? (
                                <MoveCallout
                                  hit={d}
                                  clientName={clientName}
                                  form={
                                    <form
                                      action={action}
                                      onSubmit={() => {
                                        lastMove.current = [
                                          d.id,
                                          ...(d.project?.otherDeals.map((o) => o.id) ?? []),
                                        ];
                                      }}
                                      className="mt-2 flex gap-2"
                                    >
                                      <input type="hidden" name="clientId" value={clientId} />
                                      <input type="hidden" name="dealId" value={d.id} />
                                      <SubmitButton
                                        className="btn-primary btn-sm"
                                        pendingLabel="Moving…"
                                      >
                                        Confirm move
                                      </SubmitButton>
                                      <button
                                        type="button"
                                        className="btn-ghost btn-sm"
                                        onClick={() => setConfirming(null)}
                                      >
                                        Cancel
                                      </button>
                                    </form>
                                  }
                                />
                              ) : null}
                            </div>
                            {done || confirming === d.id ? null : (
                              <button
                                type="button"
                                className="btn-secondary btn-sm whitespace-nowrap"
                                onClick={() => setConfirming(d.id)}
                              >
                                Move here
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                <div className="mt-4 flex justify-end">
                  <button type="button" className="btn-secondary" onClick={close}>
                    Done
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/**
 * Everything "Move here" will change, said before it happens: which account
 * the deal leaves, and the project and other deals that go with it - each
 * named with the account it's on now, since on a duplicate cleanup those are
 * exactly what somebody needs to check.
 */
function MoveCallout({
  hit,
  clientName,
  form,
}: {
  hit: DealSearchHit;
  clientName: string;
  form: React.ReactNode;
}) {
  const project = hit.project;
  return (
    <div
      role="status"
      className="mt-2 rounded-lg border border-warn-500/30 bg-warn-50 px-3 py-2 text-xs text-warn-700"
    >
      <p className="font-medium">Move to {clientName}?</p>
      <ul className="ml-4 mt-1 list-disc">
        <li>
          This deal, now on <strong>{hit.clientName}</strong>
        </li>
        {project ? (
          <li>
            The project &ldquo;{project.name}&rdquo;, now{" "}
            {project.clientName ? (
              <>
                on <strong>{project.clientName}</strong>
              </>
            ) : (
              "on no account"
            )}
          </li>
        ) : null}
        {project?.otherDeals.map((o) => (
          <li key={o.id}>
            Its deal &ldquo;
            <a href={`/crm/deals/${o.id}`} target="_blank" rel="noreferrer" className="underline">
              {o.name}
            </a>
            &rdquo;, now on <strong>{o.clientName}</strong>
          </li>
        ))}
      </ul>
      {project ? (
        <p className="mt-1">
          A project and its deals stay on one account, so they all move together.
        </p>
      ) : null}
      {form}
    </div>
  );
}
