/**
 * Whether a deal has been invoiced, and how that reads.
 *
 * Two ways to be invoiced: a sent date, or the "Sent before OneSpace" label
 * for deals that went out before anyone recorded the date here - everything
 * won before July 1, 2026, and later ones where somebody has found the email.
 * Pure, so the label and the form parsing can be tested.
 */

export const SENT_BEFORE_ONESPACE = "Sent before OneSpace";

export interface InvoiceState {
  invoiceSentAt: Date | null;
  invoiceSentBeforeOneSpace: boolean;
}

export const isInvoiced = (d: InvoiceState): boolean =>
  d.invoiceSentAt !== null || d.invoiceSentBeforeOneSpace;

/**
 * What the Invoice sent field shows. A real date wins over the label: if
 * somebody later finds the actual date, that is the better answer.
 */
export function invoiceSentText(
  d: InvoiceState,
  format: (d: Date) => string,
): string | null {
  if (d.invoiceSentAt) return format(d.invoiceSentAt);
  return d.invoiceSentBeforeOneSpace ? SENT_BEFORE_ONESPACE : null;
}

export type Mark =
  | { invoiceSentAt: Date; invoiceSentBeforeOneSpace: false }
  | { invoiceSentAt: null; invoiceSentBeforeOneSpace: true };

/**
 * Read a mark from the row's buttons.
 *
 * `how` is which button was pressed: "before" for the label, "date" for a
 * date. The date is the one typed beside the button, or today when it
 * was left alone or is not a real date - pressing "Mark sent" should never
 * fail for want of a date.
 */
export function parseMark(
  how: "date" | "before",
  sentOn: string | null,
  today = new Date(),
): Mark {
  if (how === "before") return { invoiceSentAt: null, invoiceSentBeforeOneSpace: true };
  const typed =
    sentOn && /^\d{4}-\d{2}-\d{2}$/.test(sentOn) ? new Date(`${sentOn}T00:00:00.000Z`) : null;
  const day =
    typed && !Number.isNaN(typed.getTime())
      ? typed
      : new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  return { invoiceSentAt: day, invoiceSentBeforeOneSpace: false };
}

/**
 * Where to go after marking: back to the page the button was on, with its
 * filters, and nowhere else. A form field is user input, and an open
 * redirect is the classic way to turn one into a phishing link.
 */
export function safeBack(value: string | null, fallback: string): string {
  if (!value) return fallback;
  const allowed = ["/crm/deals/uninvoiced", "/crm/deals/"];
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return fallback;
  return allowed.some((p) => value === p || value.startsWith(p)) ? value : fallback;
}

/** Add or replace query parameters on a path. */
export function withParams(path: string, params: Record<string, string | null>): string {
  const [base, query = ""] = path.split("?");
  const next = new URLSearchParams(query);
  for (const [k, v] of Object.entries(params)) {
    if (v === null) next.delete(k);
    else next.set(k, v);
  }
  const q = next.toString();
  return q ? `${base}?${q}` : base;
}
