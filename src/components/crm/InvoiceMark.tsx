import {
  markInvoiceSentAction,
  markInvoiceSentBeforeAction,
} from "@/app/actions/invoice";

/**
 * Mark a deal as invoiced: on a date (today unless changed), or with the
 * "Sent before OneSpace" label when it went out before anyone kept the date
 * here. A server component and a plain form, so it works on the report's
 * rows and the deal page alike, with or without JavaScript.
 */
export function InvoiceMark({
  dealId,
  back,
  compact = false,
}: {
  dealId: string;
  /** The page to come back to, filters and all. */
  back: string;
  compact?: boolean;
}) {
  const today = new Date().toISOString().slice(0, 10);
  return (
    <form
      action={markInvoiceSentAction}
      // On a report row there's little width to spare, so the label button
      // goes underneath; on the deal page all three sit on one line.
      className={
        compact
          ? "grid grid-cols-[auto_auto] items-center gap-x-1.5 gap-y-1"
          : "flex flex-wrap items-center gap-1.5"
      }
    >
      <input type="hidden" name="id" value={dealId} />
      <input type="hidden" name="back" value={back} />
      <input
        type="date"
        name="sentOn"
        defaultValue={today}
        aria-label="Invoice sent on"
        className={`input ${compact ? "w-[8.5rem] px-2 py-1 text-xs" : "w-auto"}`}
      />
      <button type="submit" className="btn-secondary btn-sm whitespace-nowrap">
        Mark sent
      </button>
      <button
        type="submit"
        formAction={markInvoiceSentBeforeAction}
        data-mark="before"
        title="Invoiced before OneSpace kept the date"
        className={`btn-ghost btn-sm whitespace-nowrap ${compact ? "col-span-2 justify-self-start px-0 text-xs underline" : ""}`}
      >
        Sent before OneSpace
      </button>
    </form>
  );
}
