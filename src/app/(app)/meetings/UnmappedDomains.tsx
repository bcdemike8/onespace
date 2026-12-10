"use client";

import { useActionState, useState } from "react";
import {
  confirmMeetingDomainAction,
  dismissMeetingDomainAction,
} from "@/app/actions/google";
import { toggleClientArchivedAction } from "@/app/actions/projects";
import { ComboBox } from "@/components/ComboBox";
import { SubmitButton } from "@/components/SubmitButton";
import { ErrorNote } from "@/components/ui";
import type { ActionState } from "@/app/actions/google";

export interface UnmappedRow {
  domain: string;
  meetings: number;
  /** Of those, the ones you organised. Only counted on your own view. */
  hosted: number | null;
  example: string | null;
  people: string[];
  /** Attached to a client already — an archived one. A different fix. */
  archivedClientId: string | null;
  archivedClientName: string | null;
}

export interface ClientOption {
  id: string;
  name: string;
  /** Customer, Prospect… — two accounts can look alike by name alone. */
  kind?: string;
  /** Its email domains, primary first. Shown, and searched, in the picker. */
  domains?: string[];
}

export interface SkippedRow {
  title: string;
  startsAt: Date;
  reason: string;
  code: string;
  /** Whose calendar. Null on your own view, where it is always you. */
  personName: string | null;
}

/**
 * The meetings the sync passed over, and the one thing to do about each.
 *
 * A meeting is only stored when somebody in the invite is on a domain
 * mapped to a client. That is the right rule — a calendar carries far more
 * internal and prospect meetings than client ones — but it failed silently,
 * so a real client call with an unmapped domain simply wasn't there and
 * nothing on any screen said why.
 *
 * Two buttons per row, because there are exactly two true answers: this is a
 * client (say which), or it isn't (stop asking). Anything else is a list
 * that grows forever and gets ignored.
 */
export function UnmappedDomains({
  scope,
  total,
  rows,
  clients,
  skipped,
  skippedTotal,
  admin,
}: {
  /** everyone: an admin's whole-team view. mine: your own calendar only. */
  scope: "everyone" | "mine";
  /** The meetings behind the list, for the heading. */
  total: number;
  rows: UnmappedRow[];
  clients: ClientOption[];
  /** The passed-over meetings themselves, newest first. */
  skipped: SkippedRow[];
  skippedTotal: number;
  admin: boolean;
}) {
  const mine = scope === "mine";
  // Up here rather than on the row: once a domain is on an account it isn't
  // unmatched any more, so its row leaves the list - and a confirmation on
  // the row would leave with it, unread.
  const [added, setAdded] = useState<string | null>(null);
  // On your own view the unmatched calls are on the list, filed as internal,
  // so "not shown" would be untrue. What they are is unmatched.
  const heading = mine
    ? rows.length > 0
      ? `${total.toLocaleString()} of your meetings ${total === 1 ? "isn't" : "aren't"} matched to a client`
      : `${skippedTotal.toLocaleString()} of your calendar entries not shown`
    : `${total.toLocaleString()} meeting${total === 1 ? "" : "s"} not shown`;

  return (
    // No overflow-hidden: it clipped the client type-ahead's dropdown out of
    // existence — present in the DOM, invisible on the screen. The rounded
    // bottom is done on the inner panel instead.
    <details className="card group mb-4 border-warn-500/30 bg-warn-50/40 p-0">
      <summary className="flex cursor-pointer list-none items-baseline gap-2 px-4 py-3 hover:bg-warn-50 [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden
          className="inline-block w-3 shrink-0 text-warn-700 transition-transform group-open:rotate-90"
        >
          ▸
        </span>
        <h2 className="text-sm font-semibold text-warn-700">
          {heading}
        </h2>
        <span className="text-xs text-ink-600">
          {rows.length === 0
            ? "open for what they were, and why"
            : `${rows.length} ${rows.length === 1 ? "company" : "companies"} in those invites ${rows.length === 1 ? "isn't" : "aren't"} being matched`}
        </span>
      </summary>

      <div className="rounded-b-xl border-t border-warn-500/20 bg-white">
        {mine ? (
          <p className="px-4 py-2 text-xs text-ink-600">
            A meeting is matched to a client when somebody in the invite is on
            that account&rsquo;s email domain. These companies were on your
            calls but aren&rsquo;t on any account, so the calls are filed as
            internal. If one is a client, add it to their account and press Sync
            my calendar.
          </p>
        ) : (
          <p className="px-4 py-2 text-xs text-ink-600">
            A meeting is only kept when somebody in the invite is on a client&rsquo;s
            email domain — otherwise every internal call and recruiter chat would
            be in your list. Attach a company to a client and press Sync, and its
            meetings appear.
          </p>
        )}

        {added ? (
          <p
            role="status"
            className="mx-4 mb-2 flex items-baseline gap-2 rounded-lg bg-good-50 px-3 py-2 text-xs text-good-700"
          >
            <span className="flex-1">{added}</span>
            <button
              type="button"
              className="text-good-700 underline"
              onClick={() => setAdded(null)}
            >
              Dismiss
            </button>
          </p>
        ) : null}

        {rows.length > 0 ? (
          <ul className="divide-y divide-ink-100 border-t border-ink-100">
            {rows.map((row) => (
              <Row
                key={row.domain}
                row={row}
                clients={clients}
                admin={admin}
                onAdded={setAdded}
              />
            ))}
          </ul>
        ) : null}

        {/* The meetings themselves, by name.
            The list above is by company, which cannot describe a meeting
            that had nobody external in the invite — there is no company to
            file it under. That is the case that stayed invisible through
            three rounds of looking for it. */}
        {skipped.length > 0 ? (
          <div className="rounded-b-xl border-t border-ink-100">
            <p className="px-4 pt-3 pb-1 text-xs font-medium text-ink-700">
              What was passed over, and why
            </p>
            <ul className="divide-y divide-ink-100">
              {skipped.map((m, i) => (
                <li key={i} className="px-4 py-2 text-sm">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="text-ink-900">{m.title}</span>
                    <span className="text-xs text-ink-500">
                      {m.startsAt.toLocaleDateString("en-US", {
                        timeZone: "UTC",
                        month: "short",
                        day: "numeric",
                      })}
                      {m.personName ? ` · ${m.personName}` : null}
                    </span>
                  </div>
                  <p className="text-xs text-ink-500">{m.reason}</p>
                </li>
              ))}
            </ul>
            {skippedTotal > skipped.length ? (
              <p className="px-4 py-2 text-xs text-ink-400">
                The {skipped.length} most recent of{" "}
                {skippedTotal.toLocaleString()}.
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </details>
  );
}

/** "autorabit.com" → "Autorabit": a starting point for the name, not a guess. */
function nameFromDomain(domain: string): string {
  const stem = domain.split(".")[0] ?? domain;
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

/** "pacrim.com, pacrim.io +2" — enough to recognise an account by. */
function domainsHint(domains: string[]): string {
  if (domains.length <= 2) return domains.join(", ");
  return `${domains.slice(0, 2).join(", ")} +${domains.length - 2}`;
}

function Row({
  row,
  clients,
  admin,
  onAdded,
}: {
  row: UnmappedRow;
  clients: ClientOption[];
  admin: boolean;
  onAdded: (message: string) => void;
}) {
  const [attachState, attach] = useActionState(
    async (prev: ActionState, data: FormData) => {
      const result = await confirmMeetingDomainAction(prev, data);
      if (result.ok && result.message) onAdded(result.message);
      return result;
    },
    {},
  );
  // Which account is picked, so the form can say what it already has.
  const [picked, setPicked] = useState<string | null>(null);
  const [ignoreState, ignore] = useActionState(dismissMeetingDomainAction, {});
  const [open, setOpen] = useState(false);
  // The company nobody has matched is often the company nobody has put in
  // the CRM yet: "New account" swaps the picker for a name box.
  const [creating, setCreating] = useState(false);

  /**
   * Already attached, to a client somebody archived.
   *
   * Archiving is meant to stop a finished client's meetings being suggested,
   * so this is working as intended right up to the moment it isn't — when
   * the client came back and nobody un-archived them. Telling somebody to
   * attach the domain here would be wrong twice: it is attached, and the
   * attach would be refused as a duplicate.
   */
  const archived = row.archivedClientName && row.archivedClientId;

  // The domains go in the hint, which the picker also searches: typing
  // "pacrim" finds Pacific Rim Capital by the domain it already has.
  const options = clients.map((c) => ({
    value: c.id,
    label: c.name,
    hint:
      [c.kind, c.domains?.length ? domainsHint(c.domains) : null]
        .filter(Boolean)
        .join(" · ") || undefined,
  }));
  const pickedDomains = clients.find((c) => c.id === picked)?.domains ?? [];

  const close = () => {
    setOpen(false);
    setCreating(false);
    setPicked(null);
  };

  return (
    <li className="px-4 py-2.5 text-sm">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-medium text-ink-900">{row.domain}</span>
        <span className="text-xs text-ink-500">
          {row.meetings} meeting{row.meetings === 1 ? "" : "s"}
          {row.hosted ? ` · you hosted ${row.hosted}` : ""}
          {row.people.length > 0 ? ` · ${row.people.join(", ")}` : ""}
        </span>
        {row.example ? (
          <span className="w-full truncate text-xs text-ink-500 sm:w-auto">
            e.g. {row.example}
          </span>
        ) : null}

        <span className="ml-auto flex shrink-0 gap-2">
          {archived ? (
            admin ? (
              <form action={toggleClientArchivedAction}>
                <input type="hidden" name="id" value={row.archivedClientId!} />
                <SubmitButton
                  pendingLabel="Bringing back…"
                  className="btn-secondary btn-sm"
                >
                  Un-archive {row.archivedClientName}
                </SubmitButton>
              </form>
            ) : null
          ) : (
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => (open ? close() : setOpen(true))}
            >
              {open ? "Cancel" : "This is a client"}
            </button>
          )}

          {/* Two separate forms, side by side and never nested: one deals
              with the client, the other says never ask again. */}
          {archived ? null : (
            <form action={ignore}>
              <input type="hidden" name="domain" value={row.domain} />
              <SubmitButton pendingLabel="Hiding…" className="btn-ghost btn-sm">
                Not a client
              </SubmitButton>
            </form>
          )}
        </span>
      </div>

      {archived ? (
        <p className="mt-1 text-xs text-warn-700">
          {row.domain} is already attached to {row.archivedClientName}, which is
          archived — so their meetings stop being suggested.{" "}
          {admin
            ? "Bring them back and press Sync."
            : "Ask an admin to bring them back, then press Sync my calendar."}
        </p>
      ) : null}

      {open && !archived ? (
        <form action={attach} className="mt-2 flex flex-wrap items-center gap-2">
          <input type="hidden" name="domain" value={row.domain} />
          {creating ? (
            <>
              <input
                name="newName"
                required
                autoFocus
                defaultValue={nameFromDomain(row.domain)}
                aria-label="New account name"
                className="input w-56"
              />
              <select
                name="accountType"
                defaultValue="CURRENT_CUSTOMER"
                aria-label="Account type"
                className="input w-auto"
              >
                <option value="CURRENT_CUSTOMER">Customer</option>
                <option value="PROSPECT">Prospect</option>
                <option value="PREVIOUS_CUSTOMER">Previous customer</option>
              </select>
              <SubmitButton pendingLabel="Creating…" className="btn-primary btn-sm">
                Create and add {row.domain}
              </SubmitButton>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setCreating(false)}
              >
                Pick an existing account
              </button>
            </>
          ) : (
            <>
              <ComboBox
                name="clientId"
                required
                className="w-72"
                placeholder={`Which account is ${row.domain}?`}
                options={options}
                onChange={setPicked}
              />
              <SubmitButton pendingLabel="Adding…" className="btn-primary btn-sm">
                Add to account
              </SubmitButton>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setCreating(true)}
              >
                Not in the list? New account
              </button>
            </>
          )}
          <span className="w-full text-xs text-ink-500">
            {!creating && pickedDomains.length > 0 ? (
              <>
                It already has {pickedDomains.join(", ")}. {row.domain} is added
                alongside {pickedDomains.length === 1 ? "it" : "them"}, not instead
                &mdash; every one of the account&rsquo;s domains matches meetings.
              </>
            ) : (
              <>{row.domain} goes on the account&rsquo;s email domains.</>
            )}{" "}
            Then press Sync my calendar to match the meetings.
          </span>
        </form>
      ) : null}

      <ErrorNote message={attachState.error ?? ignoreState.error} />
    </li>
  );
}
