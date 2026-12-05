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
  const [state, action] = useActionState(moveDealToAccountAction, {});
  const lastMove = useRef<string | null>(null);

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
      const id = lastMove.current;
      setMoved((m) => (m.includes(id) ? m : [...m, id]));
      lastMove.current = null;
    }
  }, [state]);

  const close = () => {
    setOpen(false);
    setQuery("");
    setHits(null);
    setMoved([]);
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
                                  {d.project.otherDeals > 0
                                    ? `: the project and its ${d.project.otherDeals} other ${
                                        d.project.otherDeals === 1 ? "deal" : "deals"
                                      } move too`
                                    : ": the project moves too"}
                                </p>
                              ) : null}
                            </div>
                            {done ? null : (
                              <form
                                action={action}
                                onSubmit={() => {
                                  lastMove.current = d.id;
                                }}
                              >
                                <input type="hidden" name="clientId" value={clientId} />
                                <input type="hidden" name="dealId" value={d.id} />
                                <SubmitButton
                                  className="btn-secondary btn-sm whitespace-nowrap"
                                  pendingLabel="Moving…"
                                >
                                  Move here
                                </SubmitButton>
                              </form>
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
