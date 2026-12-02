import Link from "next/link";
import { isAdmin, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatMedium } from "@/lib/dates";
import { money } from "@/lib/crm/view";
import { countBefore, loadUninvoiced } from "@/lib/crm/uninvoiced-data";
import {
  AGE_BUCKETS,
  asAgeBucket,
  asHoldFilter,
  asSince,
  buildUninvoiced,
  choicesFor,
  sinceParam,
  sincePresets,
  type UninvoicedRow,
} from "@/lib/crm/uninvoiced";
import { invoiceSentText } from "@/lib/crm/invoice";
import {
  markEarlierSentAction,
  markSelectedBeforeAction,
  markSelectedSentAction,
  undoBatchAction,
  undoInvoiceMarkAction,
} from "@/app/actions/invoice";
import { SelectAll, SelectionBar } from "@/components/crm/BulkInvoiceBar";
import { InvoiceMark } from "@/components/crm/InvoiceMark";
import { EmptyState, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

/**
 * Won deals with no invoice sent.
 *
 * Oldest first, with how long each has gone unbilled, so the one that
 * slipped through in August is at the top rather than buried under this
 * week's. Every filter is in the URL, so the view can be sent to whoever
 * does the invoicing.
 */
export default async function UninvoicedPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const viewer = await requireUser();
  const admin = isAdmin(viewer);
  const params = await searchParams;

  const since = asSince(params.since);
  const hold = asHoldFilter(params.hold);
  const age = asAgeBucket(params.age);

  // A batch just marked from this page is named by the modified time its
  // rows share; only the viewer's own batch is ever looked up or undone.
  const batchAt = Number(params.batch);
  const batchWhen = Number.isFinite(batchAt) && batchAt > 0 ? new Date(batchAt) : null;

  const [deals, before, marked, batch] = await Promise.all([
    loadUninvoiced(since),
    countBefore(since, { owner: params.owner, type: params.type, hold }),
    // The deal just marked from this page, for the "done - undo" line.
    params.marked
      ? db.deal.findUnique({
          where: { id: params.marked },
          select: {
            id: true,
            name: true,
            invoiceSentAt: true,
            invoiceSentBeforeOneSpace: true,
          },
        })
      : null,
    batchWhen
      ? db.deal.findMany({
          where: { lastModifiedById: viewer.id, lastModifiedAt: batchWhen },
          select: { invoiceSentAt: true, invoiceSentBeforeOneSpace: true },
        })
      : [],
  ]);
  const report = buildUninvoiced(deals, {
    hold,
    owner: params.owner,
    type: params.type,
    age,
  });

  const keep: Record<string, string | undefined> = {
    since: params.since,
    hold: params.hold,
    owner: params.owner,
    type: params.type,
    age: params.age,
  };

  const href = (base: string, changes: Record<string, string | null> = {}) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...keep, ...changes })) if (v) next.set(k, v);
    const q = next.toString();
    return q ? `${base}?${q}` : base;
  };

  const page = "/crm/deals/uninvoiced";
  /** This view, filters and all: where a mark or an undo comes back to. */
  const here = href(page);
  const bulkBlocked = !since || before.all === 0;
  const confirming = params.confirm === "before" && admin && !bulkBlocked;

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        eyebrow="Report"
        title="Not invoiced"
        subtitle={
          <>
            Closed Won {since ? `since ${formatMedium(since)}` : "at any time"} with no
            invoice sent ·{" "}
            {report.rows.length.toLocaleString()}{" "}
            {report.rows.length === 1 ? "deal" : "deals"} · {money(report.total)} ·{" "}
            <Link href="/crm/deals" className="underline">
              back to Deals
            </Link>
          </>
        }
        actions={
          <a href={href(`${page}/csv`)} className="btn-secondary btn-sm">
            Download CSV
          </a>
        }
      />

      {/* ------------------------------------------------- what just happened */}
      {marked && (marked.invoiceSentAt || marked.invoiceSentBeforeOneSpace) ? (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-brand-500/30 bg-brand-50 px-4 py-2.5 text-sm text-brand-700">
          <span>
            Marked <span className="font-medium">{marked.name}</span>{" "}
            {marked.invoiceSentAt
              ? `as invoice sent on ${invoiceSentText(marked, formatMedium)}.`
              : "as Sent before OneSpace."}
          </span>
          <form action={undoInvoiceMarkAction}>
            <input type="hidden" name="id" value={marked.id} />
            <input type="hidden" name="back" value={here} />
            <button type="submit" className="underline">
              Undo
            </button>
          </form>
        </div>
      ) : null}
      {batch.length > 0 ? (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-brand-500/30 bg-brand-50 px-4 py-2.5 text-sm text-brand-700">
          <span>
            Marked{" "}
            <span className="font-medium">
              {batch.length.toLocaleString()} {batch.length === 1 ? "deal" : "deals"}
            </span>{" "}
            {batch[0].invoiceSentAt
              ? `as invoice sent on ${invoiceSentText(batch[0], formatMedium)}.`
              : "as Sent before OneSpace."}
          </span>
          <form action={undoBatchAction}>
            <input type="hidden" name="batch" value={String(batchAt)} />
            <input type="hidden" name="back" value={here} />
            <button type="submit" className="underline">
              Undo
            </button>
          </form>
        </div>
      ) : null}
      {params.bulk ? (
        <p className="mb-4 rounded-lg border border-brand-500/30 bg-brand-50 px-4 py-2.5 text-sm text-brand-700">
          Marked {Number(params.bulk).toLocaleString()}{" "}
          {params.bulk === "1" ? "deal" : "deals"} as Sent before OneSpace. Any one can be
          undone from its deal page with Edit.
        </p>
      ) : null}

      {/* --------------------------------------------------------- age buckets */}
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {AGE_BUCKETS.map((b) => {
          const on = age === b.key;
          const { count, total } = report.buckets[b.key];
          return (
            <Link
              key={b.key}
              href={href(page, { age: on ? null : b.key })}
              aria-current={on ? "true" : undefined}
              className={`card block p-4 hover:border-ink-300 ${
                on ? "ring-2 ring-brand-500" : ""
              }`}
            >
              <p className="text-xs text-ink-500">{b.label} since close</p>
              <p
                className={`mt-1 text-2xl font-semibold tabular-nums ${
                  b.key === "90+" && count > 0 ? "text-warn-700" : "text-ink-900"
                }`}
              >
                {money(total)}
              </p>
              <p className="mt-1 text-xs text-ink-500">
                {count} {count === 1 ? "deal" : "deals"}
                {on ? " · showing only these" : ""}
              </p>
            </Link>
          );
        })}
      </div>

      {/* ------------------------------------------------------------- filters */}
      <div className="card mb-4 p-4">
        {/* Where the report starts is a judgement call, so the choices are one
            click each and the note below says what the current one leaves out. */}
        <div className="mb-3 flex flex-wrap items-center gap-1">
          <span className="mr-1 text-xs text-ink-500">Start from</span>
          {sincePresets().map((p) => {
            const on = p.since === sinceParam(since);
            return (
              <Link
                key={p.label}
                href={href(page, { since: p.since })}
                aria-current={on ? "true" : undefined}
                className={on ? "btn-secondary btn-sm" : "btn-ghost btn-sm"}
              >
                {p.label}
              </Link>
            );
          })}
        </div>
        <form action={page} className="flex flex-wrap items-end gap-3">
          {params.age ? <input type="hidden" name="age" value={params.age} /> : null}

          <Field label="Closed on or after">
            <input
              type="date"
              name="since"
              defaultValue={since ? sinceParam(since) : ""}
              className="input"
            />
          </Field>
          <Choice label="Owner" name="owner" value={params.owner} options={choicesFor(deals, "owner")} />
          <Choice label="Type" name="type" value={params.type} options={choicesFor(deals, "type")} />
          <Field label="Partner hold">
            <select name="hold" defaultValue={hold === "include" ? "" : hold} className="input">
              <option value="">Include</option>
              <option value="exclude">Leave out</option>
              <option value="only">Only on hold</option>
            </select>
          </Field>

          <button type="submit" className="btn-secondary">
            Apply
          </button>
          <Link href={page} className="btn-ghost btn-sm">
            Clear filters
          </Link>
        </form>
        {since ? (
          <p className="mt-3 text-sm text-ink-500">
            {before.count === 0 ? (
              <>Nothing earlier is waiting on an invoice.</>
            ) : (
              <>
                Before {formatMedium(since)}:{" "}
                <span className="font-medium text-ink-700">
                  {before.count.toLocaleString()} more won{" "}
                  {before.count === 1 ? "deal" : "deals"} · {money(before.total)}
                </span>{" "}
                with no invoice sent or paid date, not shown.{" "}
                <Link href={href(page, { since: "all", age: null })} className="underline">
                  Show all time
                </Link>
              </>
            )}
            {admin && !bulkBlocked && !confirming ? (
              <>
                {" · "}
                <Link href={href(page, { confirm: "before" })} className="underline">
                  Mark everything before {formatMedium(since)} as Sent before OneSpace
                </Link>
              </>
            ) : null}
          </p>
        ) : null}
        {confirming && since ? (
          <form
            action={markEarlierSentAction}
            className="mt-3 rounded-lg border border-warn-500/30 bg-warn-50 p-3 text-sm text-warn-700"
          >
            <p>
              Label{" "}
              <span className="font-medium">
                {before.all.toLocaleString()} won {before.all === 1 ? "deal" : "deals"}
              </span>{" "}
              closed before {formatMedium(since)}
              {params.owner || params.type || hold !== "include"
                ? " (matching the filters above)"
                : ""}{" "}
              as <span className="font-medium">Sent before OneSpace</span>?
              {before.all > before.count
                ? ` ${(before.all - before.count).toLocaleString()} of them already ${
                    before.all - before.count === 1 ? "has" : "have"
                  } a paid date.`
                : ""}{" "}
              They stop counting as not invoiced. Each one can be undone from its deal page.
            </p>
            <input type="hidden" name="since" value={sinceParam(since)} />
            <input type="hidden" name="owner" value={params.owner ?? ""} />
            <input type="hidden" name="type" value={params.type ?? ""} />
            <input type="hidden" name="hold" value={params.hold ?? ""} />
            <input type="hidden" name="back" value={here} />
            <div className="mt-2 flex gap-2">
              <button type="submit" className="btn-primary btn-sm">
                Mark {before.all.toLocaleString()} {before.all === 1 ? "deal" : "deals"}
              </button>
              <Link href={here} className="btn-ghost btn-sm">
                Cancel
              </Link>
            </div>
          </form>
        ) : null}
        {!since ? (
          <p className="mt-3 text-sm text-ink-500">
            Showing every won deal ever recorded without an invoice date, including ones
            from Salesforce that may have been billed but never marked.
          </p>
        ) : null}
      </div>

      {report.rows.length === 0 ? (
        <EmptyState
          title="Nothing waiting on an invoice"
          body="Every won deal in this window has an invoice sent date. Move the date back or clear a filter to look further."
        />
      ) : (
        <DealTable id="mark-owed" rows={report.rows} total={report.total} back={here} />
      )}

      {/* ------------------------------------------- paid but never marked sent */}
      {report.paidNotMarkedSent.length > 0 ? (
        <section className="mt-8">
          <h2 className="mb-1 text-sm font-medium text-ink-900">
            Paid, but no invoice sent date ({report.paidNotMarkedSent.length})
          </h2>
          <p className="mb-3 text-sm text-ink-500">
            These were invoiced. The paid date is filled in and the sent date isn&apos;t, so
            they aren&apos;t counted above. Mark them sent, with the date or as Sent before
            OneSpace, to clear them.
          </p>
          <DealTable id="mark-paid" rows={report.paidNotMarkedSent} back={here} paid />
        </section>
      ) : null}
    </div>
  );
}

function DealTable({
  id,
  rows,
  total,
  back,
  paid = false,
}: {
  /** The bulk form's id, which this table's checkboxes belong to. */
  id: string;
  rows: UninvoicedRow[];
  total?: number;
  back: string;
  paid?: boolean;
}) {
  const head = "px-3 py-2 text-xs font-medium whitespace-nowrap text-ink-600";
  return (
    <div className="card overflow-hidden p-0">
      <SelectionBar
        formId={id}
        back={back}
        markSent={markSelectedSentAction}
        markBefore={markSelectedBeforeAction}
      />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[62rem] text-sm">
          <thead>
            <tr className="border-b border-ink-200">
              <th scope="col" className="w-8 py-2 pr-1 pl-3 text-left">
                <SelectAll formId={id} label="Select every deal in this list" />
              </th>
              <th scope="col" className={`${head} text-left`}>Deal</th>
              <th scope="col" className={`${head} text-left`}>Account</th>
              <th scope="col" className={`${head} text-left`}>Type</th>
              <th scope="col" className={`${head} text-left`}>Owner</th>
              <th scope="col" className={`${head} text-left`}>Closed</th>
              <th scope="col" className={`${head} text-right`}>Days</th>
              <th scope="col" className={`${head} text-left`}>
                {paid ? "Paid" : "Billing contact"}
              </th>
              <th scope="col" className={`${head} text-left`}>Payment terms</th>
              <th scope="col" className={`${head} text-right`}>Amount</th>
              <th scope="col" className={`${head} text-left`}>Mark sent</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.id} className="border-b border-ink-100/70 hover:bg-ink-50/50">
                <td className="py-2 pr-1 pl-3">
                  <input
                    type="checkbox"
                    name="ids"
                    value={d.id}
                    form={id}
                    data-amount={d.amount ?? 0}
                    aria-label={`Select ${d.name}`}
                    className="h-4 w-4 rounded border-ink-300 text-brand-600"
                  />
                </td>
                <td className="px-3 py-2">
                  <Link href={`/crm/deals/${d.id}`} className="text-ink-900 underline">
                    {d.name}
                  </Link>
                  {d.partnerHold ? (
                    <span className="chip ml-2 whitespace-nowrap bg-warn-50 text-warn-700">Partner hold</span>
                  ) : null}
                </td>
                <td className="px-3 py-2">
                  <Link href={`/crm/${d.clientId}`} className="text-ink-700 underline">
                    {d.clientName}
                  </Link>
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-ink-600">
                  {d.partnerName ?? "Direct"}
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-ink-600">{d.ownerName ?? "—"}</td>
                <td className="px-3 py-2 whitespace-nowrap text-ink-600">
                  {formatMedium(d.closeDate)}
                </td>
                <td
                  className={`px-3 py-2 text-right tabular-nums ${
                    !paid && d.days > 90 ? "font-medium text-warn-700" : "text-ink-600"
                  }`}
                >
                  {d.days}
                </td>
                <td className="px-3 py-2 text-ink-600">
                  {paid ? (
                    d.invoicePaidAt ? formatMedium(d.invoicePaidAt) : "—"
                  ) : d.billingContactName ? (
                    <>
                      {d.billingContactName}
                      {d.billingContactEmail ? (
                        <span className="block text-xs text-ink-500">{d.billingContactEmail}</span>
                      ) : null}
                    </>
                  ) : (
                    <span className="text-ink-400">None set</span>
                  )}
                </td>
                <td className="px-3 py-2 text-ink-600">{d.paymentTerms ?? "—"}</td>
                <td className="px-3 py-2 text-right font-medium tabular-nums whitespace-nowrap text-ink-900">
                  {money(d.amount)}
                </td>
                <td className="px-3 py-1.5">
                  <InvoiceMark dealId={d.id} back={back} compact />
                </td>
              </tr>
            ))}
          </tbody>
          {total !== undefined ? (
            <tfoot>
              <tr className="border-t-2 border-ink-300 font-medium">
                <td colSpan={9} className="px-3 py-2 text-ink-900">
                  {rows.length.toLocaleString()} {rows.length === 1 ? "deal" : "deals"}
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-ink-900">{money(total)}</td>
                <td />
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <span className="label">{label}</span>
      {children}
    </div>
  );
}

function Choice({
  label,
  name,
  value,
  options,
}: {
  label: string;
  name: string;
  value: string | undefined;
  options: string[];
}) {
  if (options.length < 2) return null;
  return (
    <Field label={label}>
      <select name={name} defaultValue={value ?? ""} className="input">
        <option value="">All</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </Field>
  );
}
