// Not server-only, for the same reason as deal-data.ts: the page and the CSV
// route both import it, and both are server-side.
import { db } from "@/lib/db";
import type { HoldFilter, UninvoicedDeal } from "@/lib/crm/uninvoiced";

/**
 * Won and not yet marked as invoiced, either with a date or with the
 * "Sent before OneSpace" label.
 */
const NOT_INVOICED = {
  isWon: true,
  isClosed: true,
  invoiceSentAt: null,
  invoiceSentBeforeOneSpace: false,
} as const;

export interface ViewFilters {
  owner?: string;
  type?: string;
  hold?: HoldFilter;
}

/**
 * Won deals closed on or after `since` (or ever, when it is null) with no
 * Invoice Sent date.
 *
 * One query behind the page and the CSV, so the two cannot disagree about
 * which deals are owed an invoice. Everything else - the paid-but-not-sent
 * split, the filters, the order - happens in uninvoiced.ts.
 */
export async function loadUninvoiced(since: Date | null): Promise<UninvoicedDeal[]> {
  const rows = await db.deal.findMany({
    where: {
      ...NOT_INVOICED,
      closeDate: since ? { gte: since } : { not: null },
    },
    select: {
      id: true,
      name: true,
      amount: true,
      closeDate: true,
      paymentTerms: true,
      partnerHold: true,
      invoicePaidAt: true,
      projectCompletionDate: true,
      client: { select: { id: true, name: true } },
      owner: { select: { name: true } },
      partner: { select: { name: true } },
      billingContact: { select: { firstName: true, lastName: true, email: true } },
    },
  });

  return rows.map((d) => ({
    id: d.id,
    name: d.name,
    clientId: d.client.id,
    clientName: d.client.name,
    partnerName: d.partner?.name ?? null,
    ownerName: d.owner?.name ?? null,
    amount: d.amount === null ? null : Number(d.amount),
    // The where clause guarantees it; the type does not know that.
    closeDate: d.closeDate!,
    paymentTerms: d.paymentTerms,
    partnerHold: d.partnerHold,
    billingContactName: d.billingContact
      ? [d.billingContact.firstName, d.billingContact.lastName].filter(Boolean).join(" ")
      : null,
    billingContactEmail: d.billingContact?.email ?? null,
    invoicePaidAt: d.invoicePaidAt,
    projectCompletionDate: d.projectCompletionDate,
  }));
}

/**
 * Won deals closed before the cutoff and not yet marked as invoiced, under
 * the same owner, type and hold filters as the table - so the note under a
 * filtered view, and the bulk mark it offers, mean that view's deals and
 * not everybody's.
 */
export function beforeWhere(since: Date, f: ViewFilters = {}) {
  return {
    ...NOT_INVOICED,
    closeDate: { lt: since },
    ...(f.owner ? { owner: { name: f.owner } } : {}),
    ...(f.type === "Direct"
      ? { partnerId: null }
      : f.type
        ? { partner: { name: f.type } }
        : {}),
    ...(f.hold === "exclude"
      ? { partnerHold: false }
      : f.hold === "only"
        ? { partnerHold: true }
        : {}),
  };
}

/**
 * What the cutoff is leaving out. The number a person needs to choose the
 * cutoff - "start in January" reads differently once it says it hides 214
 * deals.
 *
 * `count` and `total` are the ones with no paid date either: money that may
 * genuinely be owed. `all` adds the ones with a paid date, because the bulk
 * "Sent before OneSpace" mark covers those too - they were invoiced.
 */
export async function countBefore(
  since: Date | null,
  f: ViewFilters = {},
): Promise<{ count: number; total: number; all: number }> {
  if (!since) return { count: 0, total: 0, all: 0 };
  const where = beforeWhere(since, f);
  const [unpaid, all] = await Promise.all([
    db.deal.aggregate({
      where: { ...where, invoicePaidAt: null },
      _count: { _all: true },
      _sum: { amount: true },
    }),
    db.deal.count({ where }),
  ]);
  return {
    count: unpaid._count._all,
    total: Number(unpaid._sum.amount ?? 0),
    all,
  };
}
