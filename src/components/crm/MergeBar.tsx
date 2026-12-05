"use client";

import { useActionState, useEffect, useState } from "react";
import {
  mergeSelectedAction,
  undoMergeAction,
  type MergeState,
} from "@/app/actions/merge";
import { SubmitButton } from "@/components/SubmitButton";
import { MERGE_FORM } from "@/lib/crm/duplicates";

/**
 * The bar on the Possible duplicates report: what's ticked, and the button
 * that merges it.
 *
 * The keep radios and merge boxes are plain inputs rendered by the server,
 * joined to this form with the `form` attribute, so a group's table doesn't
 * have to sit inside the form. This adds only what needs a browser: the
 * count, ticking every ready group at once, and keeping a group's "keep"
 * account from also being ticked to merge.
 */


const boxes = () =>
  Array.from(
    document.querySelectorAll<HTMLInputElement>(
      `input[type="checkbox"][name="merge"][form="${MERGE_FORM}"]`,
    ),
  );

/** Disable the merge box of whichever account is chosen to keep in each group. */
function syncKeeps() {
  for (const box of boxes()) {
    const [group, id] = box.value.split("|");
    const keep = document.querySelector<HTMLInputElement>(
      `input[type="radio"][name="keep.${group}"][form="${MERGE_FORM}"]:checked`,
    );
    const isKeep = keep?.value === id;
    if (isKeep) box.checked = false;
    box.disabled = isKeep;
  }
}

export function MergeBar() {
  const [state, action] = useActionState(mergeSelectedAction, {} as MergeState);
  const [count, setCount] = useState(0);

  useEffect(() => {
    const sync = () => {
      syncKeeps();
      setCount(boxes().filter((b) => b.checked).length);
    };
    sync();
    document.addEventListener("change", sync);
    return () => document.removeEventListener("change", sync);
  }, []);

  // After a merge the page re-renders without the merged rows; recount.
  useEffect(() => {
    document.dispatchEvent(new Event("change"));
  }, [state]);

  const tickReady = (on: boolean) => {
    for (const b of boxes()) if (!b.disabled && b.dataset.ready === "1") b.checked = on;
    document.dispatchEvent(new Event("change"));
  };
  const clear = () => {
    for (const b of boxes()) b.checked = false;
    document.dispatchEvent(new Event("change"));
  };

  const ok = state.results?.filter((r) => r.ok) ?? [];
  const failed = state.results?.filter((r) => !r.ok) ?? [];

  return (
    <div className="sticky top-0 z-10 mb-4">
      <form
        id={MERGE_FORM}
        action={action}
        onSubmit={(e) => {
          if (
            !window.confirm(
              `Merge ${count} ${count === 1 ? "account" : "accounts"} into the account marked Keep in ${
                count === 1 ? "its group" : "their groups"
              }? Everything attached moves across. Each merge can be undone from Recent merges.`,
            )
          ) {
            e.preventDefault();
          }
        }}
        className={`card flex flex-wrap items-center gap-2 px-3 py-2 text-sm ${
          count ? "bg-brand-50 text-ink-900" : "text-ink-500"
        }`}
      >
        <span className="mr-auto">
          {count ? (
            <span className="font-medium">
              {count} {count === 1 ? "account" : "accounts"} ticked to merge
            </span>
          ) : (
            "Tick the accounts to merge away. Each goes into the account marked Keep in its group."
          )}
        </span>
        <button type="button" onClick={() => tickReady(true)} className="btn-ghost btn-sm">
          Tick all that can merge now
        </button>
        <button type="button" onClick={clear} disabled={!count} className="btn-ghost btn-sm">
          Clear
        </button>
        <SubmitButton disabled={!count} pendingLabel="Merging…" className="btn-primary btn-sm">
          Merge {count || ""} ticked
        </SubmitButton>
      </form>

      {ok.length || failed.length ? (
        <div className="mt-2 space-y-1">
          {ok.length ? (
            <details className="rounded-lg border border-good-500/30 bg-good-50 px-3 py-2 text-sm text-good-700">
              <summary className="cursor-pointer">
                Merged {ok.length} {ok.length === 1 ? "account" : "accounts"}. Undo any of
                them from Recent merges below.
              </summary>
              <ul className="mt-1 list-disc pl-5">
                {ok.map((r, i) => (
                  <li key={i}>{r.message}</li>
                ))}
              </ul>
            </details>
          ) : null}
          {failed.length ? (
            <div className="rounded-lg border border-bad-500/30 bg-bad-50 px-3 py-2 text-sm text-bad-700">
              <p>
                {failed.length} {failed.length === 1 ? "wasn't" : "weren't"} merged:
              </p>
              <ul className="mt-1 list-disc pl-5">
                {failed.map((r, i) => (
                  <li key={i}>{r.message}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function UndoMerge({ id }: { id: string }) {
  const [state, action] = useActionState(undoMergeAction, {} as MergeState);
  const result = state.results?.[0];
  return (
    <form action={action} className="inline">
      <input type="hidden" name="id" value={id} />
      <SubmitButton pendingLabel="Undoing…" className="text-xs text-ink-500 underline hover:text-ink-800">
        Undo
      </SubmitButton>
      {result && !result.ok ? (
        <span className="ml-2 text-xs text-bad-700">{result.message}</span>
      ) : null}
    </form>
  );
}
