"use client";

import { useEffect, useRef, useState } from "react";
import { money } from "@/lib/crm/view";

/**
 * Tick several deals on the Not invoiced report and mark them together.
 *
 * The row checkboxes are plain inputs rendered by the server, joined to the
 * bar's form with the `form` attribute rather than by sitting inside it:
 * each row already holds its own Mark sent form, and a form inside a form
 * is not allowed. This file only adds what needs a browser - the header box
 * that ticks every row, and the running "3 selected · $26,100".
 */

type Action = (form: FormData) => void | Promise<void>;

const boxesFor = (formId: string) =>
  Array.from(
    document.querySelectorAll<HTMLInputElement>(
      `input[type="checkbox"][name="ids"][form="${formId}"]`,
    ),
  );

/** Re-read the ticks whenever any checkbox on the page changes. */
function useSelection(formId: string) {
  const [selection, setSelection] = useState({ count: 0, of: 0, total: 0 });

  useEffect(() => {
    const sync = () => {
      const boxes = boxesFor(formId);
      const ticked = boxes.filter((b) => b.checked);
      setSelection({
        count: ticked.length,
        of: boxes.length,
        total: ticked.reduce((s, b) => s + Number(b.dataset.amount || 0), 0),
      });
    };
    sync();
    document.addEventListener("change", sync);
    return () => document.removeEventListener("change", sync);
  }, [formId]);

  return selection;
}

/** The box in the header: ticks or clears every row in this table. */
export function SelectAll({ formId, label }: { formId: string; label: string }) {
  const { count, of } = useSelection(formId);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (ref.current) ref.current.indeterminate = count > 0 && count < of;
  }, [count, of]);

  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      checked={of > 0 && count === of}
      onChange={(e) => {
        for (const b of boxesFor(formId)) b.checked = e.target.checked;
        // Setting .checked doesn't fire change; tell the bar ourselves.
        document.dispatchEvent(new Event("change"));
      }}
      className="h-4 w-4 rounded border-ink-300 text-brand-600"
    />
  );
}

/** The bar above the table: what's ticked, and the two ways to mark it. */
export function SelectionBar({
  formId,
  back,
  markSent,
  markBefore,
}: {
  formId: string;
  back: string;
  markSent: Action;
  markBefore: Action;
}) {
  const { count, total } = useSelection(formId);
  const none = count === 0;
  const today = new Date().toISOString().slice(0, 10);

  return (
    <form
      id={formId}
      action={markSent}
      className={`flex flex-wrap items-center gap-2 border-b border-ink-200 px-3 py-2 text-sm ${
        none ? "text-ink-500" : "bg-brand-50 text-ink-900"
      }`}
    >
      <input type="hidden" name="back" value={back} />
      <span className="mr-auto">
        {none ? (
          "Tick deals to mark several at once"
        ) : (
          <>
            <span className="font-medium">
              {count} selected
            </span>{" "}
            · {money(total)}
          </>
        )}
      </span>
      <input
        type="date"
        name="sentOn"
        defaultValue={today}
        aria-label="Invoices sent on"
        disabled={none}
        className="input w-[8.5rem] px-2 py-1 text-xs"
      />
      <button type="submit" disabled={none} className="btn-secondary btn-sm whitespace-nowrap">
        Mark selected as sent
      </button>
      <button
        type="submit"
        formAction={markBefore}
        disabled={none}
        className="btn-secondary btn-sm whitespace-nowrap"
      >
        Mark selected as Sent before OneSpace
      </button>
    </form>
  );
}
