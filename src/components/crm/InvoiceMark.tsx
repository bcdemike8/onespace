import {
  markInvoiceSentAction,
  markInvoiceSentBeforeAction,
} from "@/app/actions/invoice";

/**
 * Mark a deal as invoiced: on a date (today unless changed), or with the
 * "Sent before OneSpace" label when it went out before anyone kept the date
 * here. A server component and a plain form, so it works on the report's
 * rows and the deal page alike, with or without JavaScript.
 *
 * On a report row (`compact`) there is no date field: the row's button
 * means today, and any other date goes through the bar above the table -
 * tick the deal, set the date there. One date box per row was what pushed
 * the table off the edge of the screen.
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
      className={
        compact ? "flex flex-col items-start gap-1" : "flex flex-wrap items-center gap-1.5"
      }
    >
      <input type="hidden" name="id" value={dealId} />
      <input type="hidden" name="back" value={back} />
      {compact ? null : (
        <input
          type="date"
          name="sentOn"
          defaultValue={today}
          aria-label="Invoice sent on"
          className="input w-auto"
        />
      )}
      <button type="submit" className="btn-secondary btn-sm whitespace-nowrap">
        {compact ? "Sent today" : "Mark sent"}
      </button>
      <button
        type="submit"
        formAction={markInvoiceSentBeforeAction}
        data-mark="before"
        title="Invoiced before OneSpace kept the date"
        className={`btn-ghost btn-sm whitespace-nowrap ${compact ? "px-0 text-xs underline" : ""}`}
      >
        Sent before OneSpace
      </button>
    </form>
  );
}
