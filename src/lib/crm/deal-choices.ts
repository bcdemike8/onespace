import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { toISODate } from "@/lib/dates";
import { RECENT_WON_DAYS, type DealChoice } from "@/lib/crm/project-deal";

/**
 * The deals a project could be linked to, shaped for a picker: not lost, not
 * already another project's, on an account that isn't archived.
 *
 * With `clientId`, only that account's deals; with `clientIds`, only those
 * accounts' (the Projects without a deal report, loading every row's picker
 * in one query). Without either, the New Project form
 * wants every one (it narrows them as an account is picked); a single
 * project's page passes `recentOnly` so it doesn't load years of old wins to
 * show a handful.
 */
export async function loadDealChoices({
  clientId,
  clientIds,
  recentOnly = false,
}: {
  clientId?: string | null;
  clientIds?: string[];
  recentOnly?: boolean;
} = {}): Promise<DealChoice[]> {
  const where: Prisma.DealWhereInput = {
    projectId: null,
    stage: { not: "CLOSED_LOST" },
    client: { archivedAt: null },
  };
  if (clientId) where.clientId = clientId;
  else if (clientIds) where.clientId = { in: clientIds };
  else if (recentOnly) {
    const cutoff = new Date(Date.now() - RECENT_WON_DAYS * 86_400_000);
    where.OR = [
      { stage: { not: "CLOSED_WON" } },
      { closeDate: { gte: cutoff } },
    ];
  }

  const deals = await db.deal.findMany({
    where,
    select: {
      id: true,
      name: true,
      clientId: true,
      partnerId: true,
      stage: true,
      closeDate: true,
      amount: true,
      hoursSold: true,
      client: { select: { name: true } },
    },
    orderBy: [{ closeDate: "desc" }, { name: "asc" }],
  });

  return deals.map((d) => ({
    id: d.id,
    name: d.name,
    clientId: d.clientId,
    clientName: d.client.name,
    partnerId: d.partnerId,
    stage: d.stage,
    closeDate: d.closeDate ? toISODate(d.closeDate) : null,
    amount: d.amount === null ? null : Number(d.amount),
    hoursSold: d.hoursSold,
  }));
}
