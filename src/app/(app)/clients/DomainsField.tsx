"use client";

import { useActionState, useRef } from "react";
import { addClientDomainsAction, removeClientDomainAction } from "@/app/actions/google";
import { SubmitButton } from "@/components/SubmitButton";
import { primaryFirst } from "@/lib/domains";
import { ErrorNote } from "@/components/ui";

/**
 * The email domains that mean "this client".
 *
 * This is the one piece of setup the whole Google integration rests on: a
 * meeting or an email is matched to a client by the domain its people are on.
 * A client with no domain here still works, it just never matches
 * automatically.
 */
export function DomainsField({
  clientId,
  website,
  domains,
}: {
  clientId: string;
  /** Decides which domain is shown as primary - see primaryFirst. */
  website: string | null;
  domains: { id: string; domain: string; createdAt: Date }[];
}) {
  const [state, action] = useActionState(addClientDomainsAction, {} as { error?: string; ok?: boolean });
  const form = useRef<HTMLFormElement>(null);
  const ordered = primaryFirst(website, domains);

  return (
    <div className="mt-3 border-t border-ink-100 pt-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-medium text-ink-600">Email domains</span>

        {domains.length === 0 ? (
          <span className="text-xs text-ink-400">
            none — meetings and mail from this client won&apos;t match automatically
          </span>
        ) : (
          // Primary first, labelled; the rest after it. All of them match
          // meetings and mail the same - the label only says which is the
          // company's main one.
          [ordered.primary!, ...ordered.others].map((d) => (
            <form key={d.id} action={removeClientDomainAction} className="inline">
              <input type="hidden" name="id" value={d.id} />
              <button
                type="submit"
                title={`Remove ${d.domain}`}
                className="chip bg-ink-100 text-ink-700 hover:bg-bad-50 hover:text-bad-700"
              >
                {d.domain}
                {d === ordered.primary && ordered.others.length > 0 ? (
                  <span className="text-ink-500">· primary</span>
                ) : null}
                <span aria-hidden className="text-ink-400">×</span>
                <span className="sr-only">Remove</span>
              </button>
            </form>
          ))
        )}
      </div>

      <form
        ref={form}
        action={(data) => {
          action(data);
          form.current?.reset();
        }}
        className="mt-2 flex items-center gap-2"
      >
        <input type="hidden" name="clientId" value={clientId} />
        <input
          name="domains"
          className="input max-w-xs py-1 text-xs"
          placeholder="acme.com, acme.co.uk"
          aria-label="Add email domains"
        />
        <SubmitButton pendingLabel="Adding…" className="btn-ghost btn-sm">
          Add
        </SubmitButton>
      </form>

      <ErrorNote message={state?.error} />
    </div>
  );
}
