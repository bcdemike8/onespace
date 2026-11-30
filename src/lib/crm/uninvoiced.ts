/**
 * Won deals nobody has invoiced yet.
 *
 * Pure: deals in, rows and totals out. The query that finds them lives in
 * uninvoiced-data.ts; this decides what counts, how old each one is, and
 * what order they read in, so the rules can be tested without a database.
 *
 * The rules, as agreed:
 *
 *  - Closed Won only. A deal in Contract may yet fall over; a won one is
 *    money we are owed the moment it closes.
 *  - Due from the close date. No waiting on project completion or payment
 *    terms - the days-since-close figure is what makes the old ones stand out.
 *  - Only deals closed on or after a cutoff. Salesforce never asked anyone
 *    to fill in Invoice Sent, so years of deals that were billed long ago
 *    have it blank. Without a cutoff the report is a list of history.
 *  - Partner hold stays in, tagged, because "on hold" is a reason not to
 *    invoice that somebody should still be able to see.
 *  - A deal with a paid date but no sent date was obviously invoiced; the
 *    sent date just never got typed in. It is not owed money, so it stays
 *    out of the total, but it is still a record to fix and is shown apart.
 */

export interface UninvoicedDeal {
  id: string;
  name: string;
  clientId: string;
  clientName: string;
  partnerName: string | null;
  ownerName: string | null;
  amount: number | null;
  closeDate: Date;
  paymentTerms: string | null;
  partnerHold: boolean;
  billingContactName: string | null;
  billingContactEmail: string | null;
  invoicePaidAt: Date | null;
  projectCompletionDate: Date | null;
}

/**
 * Where the report starts by default: July 1, 2026, the date the team chose.
 *
 * Salesforce never asked anyone to fill in Invoice Sent, so earlier deals
 * have it blank whether or not they were billed. Any other date - or all
 * time - is a click or a typed date away on the page.
 */
export const DEFAULT_SINCE = "2026-07-01";
export const DEFAULT_SINCE_LABEL = "Since Jul 1, 2026";

/** The `since` value that means no cutoff at all. */
export const ALL_TIME = "all";

/**
 * A yyyy-mm-dd from the URL, `null` for all time, or the default.
 *
 * An empty value is all time too: it is what the form sends when somebody
 * clears the date and presses Apply, and "no date" meaning "no cutoff" is
 * what they meant. No value at all - a fresh visit - is the default.
 * Anything else is ignored rather than guessed at.
 */
export function asSince(value: string | undefined): Date | null {
  if (value === ALL_TIME || value === "") return null;
  const v = value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : DEFAULT_SINCE;
  const d = new Date(`${v}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? new Date(`${DEFAULT_SINCE}T00:00:00.000Z`) : d;
}

export const sinceParam = (d: Date | null): string =>
  d ? d.toISOString().slice(0, 10) : ALL_TIME;

/**
 * One-click cutoffs, so whoever is deciding where the report should start
 * can try a few and see what each one brings in, without typing dates.
 */
export function sincePresets(today = new Date()): { label: string; since: string }[] {
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const d = today.getUTCDate();
  const monthsBack = (n: number) => sinceParam(new Date(Date.UTC(y, m - n, d)));
  return [
    { label: DEFAULT_SINCE_LABEL, since: DEFAULT_SINCE },
    { label: "This year", since: `${y}-01-01` },
    { label: "Last 6 months", since: monthsBack(6) },
    { label: "Last 12 months", since: monthsBack(12) },
    { label: "Last 2 years", since: monthsBack(24) },
    { label: "All time", since: ALL_TIME },
  ];
}

/** Whole days from close to today. A deal closing today is 0, not 1. */
export function daysSinceClose(closeDate: Date, today = new Date()): number {
  const start = Date.UTC(
    closeDate.getUTCFullYear(),
    closeDate.getUTCMonth(),
    closeDate.getUTCDate(),
  );
  const end = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.max(0, Math.round((end - start) / 86_400_000));
}

export type AgeBucket = "0-30" | "31-60" | "61-90" | "90+";

export const AGE_BUCKETS: { key: AgeBucket; label: string }[] = [
  { key: "0-30", label: "0–30 days" },
  { key: "31-60", label: "31–60 days" },
  { key: "61-90", label: "61–90 days" },
  { key: "90+", label: "Over 90 days" },
];

export function ageBucket(days: number): AgeBucket {
  if (days <= 30) return "0-30";
  if (days <= 60) return "31-60";
  if (days <= 90) return "61-90";
  return "90+";
}

export const asAgeBucket = (v: string | undefined): AgeBucket | undefined =>
  AGE_BUCKETS.some((b) => b.key === v) ? (v as AgeBucket) : undefined;

export type HoldFilter = "include" | "exclude" | "only";

export const asHoldFilter = (v: string | undefined): HoldFilter =>
  v === "exclude" || v === "only" ? v : "include";

export interface UninvoicedFilters {
  hold?: HoldFilter;
  owner?: string;
  type?: string;
  age?: AgeBucket;
}

export interface UninvoicedRow extends UninvoicedDeal {
  days: number;
  bucket: AgeBucket;
}

export interface UninvoicedReport {
  /** Owed an invoice: no sent date and no paid date. Oldest first. */
  rows: UninvoicedRow[];
  total: number;
  /** Count and value per age bucket, over `rows`. */
  buckets: Record<AgeBucket, { count: number; total: number }>;
  /** Paid but never marked sent. Invoiced, so not counted; worth fixing. */
  paidNotMarkedSent: UninvoicedRow[];
}

/**
 * Split, filter, age and order.
 *
 * Oldest first, because the deal that closed four months ago and was never
 * billed is the one somebody needs to see before anything else. Ties go to
 * the bigger amount, then the name, so the order never shuffles on refresh.
 */
export function buildUninvoiced(
  deals: UninvoicedDeal[],
  f: UninvoicedFilters = {},
  today = new Date(),
): UninvoicedReport {
  const hold = f.hold ?? "include";

  const aged: UninvoicedRow[] = deals
    .filter((d) => {
      if (hold === "exclude" && d.partnerHold) return false;
      if (hold === "only" && !d.partnerHold) return false;
      if (f.owner && (d.ownerName ?? "") !== f.owner) return false;
      if (f.type && (d.partnerName ?? "Direct") !== f.type) return false;
      return true;
    })
    .map((d) => {
      const days = daysSinceClose(d.closeDate, today);
      return { ...d, days, bucket: ageBucket(days) };
    })
    .sort(
      (a, b) =>
        b.days - a.days ||
        (b.amount ?? 0) - (a.amount ?? 0) ||
        a.name.localeCompare(b.name),
    );

  const owed = aged.filter((d) => !d.invoicePaidAt);
  const paidNotMarkedSent = aged.filter((d) => d.invoicePaidAt);

  const buckets = Object.fromEntries(
    AGE_BUCKETS.map((b) => [b.key, { count: 0, total: 0 }]),
  ) as UninvoicedReport["buckets"];
  for (const d of owed) {
    buckets[d.bucket].count += 1;
    buckets[d.bucket].total += d.amount ?? 0;
  }

  // The age filter narrows the table, not the buckets: the buckets are how
  // you choose one, and they should not all read zero once you have.
  const rows = f.age ? owed.filter((d) => d.bucket === f.age) : owed;

  return {
    rows,
    total: rows.reduce((s, d) => s + (d.amount ?? 0), 0),
    buckets,
    paidNotMarkedSent,
  };
}

/** The distinct owners or types, for the filter dropdowns. */
export function choicesFor(deals: UninvoicedDeal[], key: "owner" | "type"): string[] {
  const seen = new Set<string>();
  for (const d of deals) {
    const v = key === "owner" ? d.ownerName : (d.partnerName ?? "Direct");
    if (v) seen.add(v);
  }
  return [...seen].sort((a, b) => a.localeCompare(b));
}

// ----------------------------------------------------------------------- CSV

const csvCell = (v: string | number | null): string => {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const isoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

export function toCsv(rows: UninvoicedRow[]): string {
  const header = [
    "Deal",
    "Account",
    "Type",
    "Owner",
    "Close date",
    "Days since close",
    "Amount",
    "Payment terms",
    "Billing contact",
    "Billing email",
    "Partner hold",
    "Project completion date",
  ];

  const body = rows.map((d) => [
    d.name,
    d.clientName,
    d.partnerName ?? "Direct",
    d.ownerName ?? "",
    isoDate(d.closeDate),
    d.days,
    d.amount === null ? "" : d.amount,
    d.paymentTerms ?? "",
    d.billingContactName ?? "",
    d.billingContactEmail ?? "",
    d.partnerHold ? "Yes" : "",
    isoDate(d.projectCompletionDate),
  ]);

  return [header, ...body].map((r) => r.map(csvCell).join(",")).join("\r\n");
}
