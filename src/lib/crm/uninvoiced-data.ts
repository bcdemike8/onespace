// Not server-only, for the same reason as deal-data.ts: the page and the CSV
// route both import it, and both are server-side.
import { db } from "@/lib/db";
import type { UninvoicedDeal } from "@/lib/crm/uninvoiced";

/**
 * Won deals closed on or after `since` with no Invoice Sent date.
 *
 * One query behind the page and the CSV, so the two cannot disagree about
 * which deals are owed an invoice. Everything else - the paid-but-not-sent
 * split, the filters, the order - happens in uninvoiced.ts.
 */
export async function loadUninvoiced(since: Date): Promise<UninvoicedDeal[]> {
  const rows = await db.deal.findMany({
    where: {
      isWon: true,
      isClosed: true,
      invoiceSentAt: null,
      closeDate: { gte: since },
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
