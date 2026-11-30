// Not server-only, for the same reason as deal-data.ts: the page and the CSV
// route both import it, and both are server-side.
import { db } from "@/lib/db";
import type { HoldFilter, UninvoicedDeal } from "@/lib/crm/uninvoiced";

const NOT_INVOICED = { isWon: true, isClosed: true, invoiceSentAt: null } as const;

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
 * What the cutoff is leaving out: won deals closed before it with neither a
 * sent nor a paid date. The number a person needs to choose the cutoff -
 * "start in January" reads differently once it says it hides 214 deals.
 */
export async function countBefore(
  since: Date | null,
  f: { owner?: string; type?: string; hold?: HoldFilter } = {},
): Promise<{ count: number; total: number }> {
  if (!since) return { count: 0, total: 0 };
  // The same owner, type and hold filters as the table, so the note under
  // a filtered view counts that view's deals, not everybody's.
  const r = await db.deal.aggregate({
    where: {
      ...NOT_INVOICED,
      invoicePaidAt: null,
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
    },
    _count: { _all: true },
    _sum: { amount: true },
  });
  return { count: r._count._all, total: Number(r._sum.amount ?? 0) };
}
