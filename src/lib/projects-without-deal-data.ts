// Not server-only, like the CRM loaders: the page and the CSV route both
// import it, and both are server-side.
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { loadDealChoices } from "@/lib/crm/deal-choices";
import type { DealChoice } from "@/lib/crm/project-deal";
import {
  billingIn,
  statusIn,
  type BillingFilter,
  type NoDealProject,
  type StatusFilter,
} from "@/lib/projects-without-deal";

/**
 * Projects with no deal linked, under the status, billing and search
 * filters, with the time logged to each. One query behind the page and the
 * CSV so the two always list the same projects.
 */
export async function loadProjectsWithoutDeal(f: {
  status: StatusFilter;
  billing: BillingFilter;
  q?: string;
}): Promise<NoDealProject[]> {
  const statuses = statusIn(f.status);
  const billing = billingIn(f.billing);
  const q = (f.q ?? "").trim();

  const where: Prisma.ProjectWhereInput = {
    deals: { none: {} },
    ...(statuses ? { status: { in: statuses } } : {}),
    ...(billing ? { billingType: { in: billing } } : {}),
    ...(q.length >= 2
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { code: { contains: q, mode: "insensitive" } },
            { client: { name: { contains: q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const projects = await db.project.findMany({
    where,
    select: {
      id: true,
      name: true,
      code: true,
      status: true,
      billingType: true,
      startDate: true,
      dueDate: true,
      createdAt: true,
      budgetHours: true,
      budgetCents: true,
      clientId: true,
      client: { select: { name: true } },
      partner: { select: { name: true } },
      ownerId: true,
      owner: { select: { name: true } },
    },
  });

  const time = projects.length
    ? await db.timeEntry.groupBy({
        by: ["projectId"],
        where: { projectId: { in: projects.map((p) => p.id) } },
        _sum: { minutes: true },
        _max: { date: true },
      })
    : [];
  const logged = new Map(time.map((t) => [t.projectId, t]));

  return projects.map((p) => ({
    id: p.id,
    name: p.name,
    code: p.code,
    clientId: p.clientId,
    clientName: p.client?.name ?? null,
    partnerName: p.partner?.name ?? null,
    ownerId: p.ownerId,
    ownerName: p.owner?.name ?? null,
    status: p.status,
    billingType: p.billingType,
    startDate: p.startDate,
    dueDate: p.dueDate,
    createdAt: p.createdAt,
    budgetHours: p.budgetHours,
    budgetCents: p.budgetCents,
    loggedMinutes: logged.get(p.id)?._sum.minutes ?? 0,
    lastLoggedOn: logged.get(p.id)?._max.date ?? null,
  }));
}

export interface PickerData {
  /** The deals each account could link, by account id. */
  byClient: Map<string, DealChoice[]>;
  /** For projects with no account: recent and open deals from anywhere. */
  recent: DealChoice[];
  /** Each account's deals already on another project, so the picker can say where. */
  elsewhere: Map<string, { id: string; name: string; projectId: string; projectName: string }[]>;
}

/**
 * What each row's "Link a deal" picker offers - the same choices as the
 * project page's, loaded once for the whole report rather than per row:
 * only the accounts on the page, and the recent list only if some project
 * has no account.
 */
export async function loadPickerData(rows: NoDealProject[]): Promise<PickerData> {
  const clientIds = [...new Set(rows.flatMap((p) => (p.clientId ? [p.clientId] : [])))];
  const needRecent = rows.some((p) => !p.clientId);

  const [forClients, recent, taken] = await Promise.all([
    clientIds.length ? loadDealChoices({ clientIds }) : Promise.resolve([]),
    needRecent ? loadDealChoices({ recentOnly: true }) : Promise.resolve([]),
    clientIds.length
      ? db.deal.findMany({
          where: { clientId: { in: clientIds }, projectId: { not: null } },
          select: {
            id: true,
            name: true,
            clientId: true,
            project: { select: { id: true, name: true } },
          },
          orderBy: [{ closeDate: "desc" }, { name: "asc" }],
        })
      : Promise.resolve([]),
  ]);

  const elsewhere = new Map<string, { id: string; name: string; projectId: string; projectName: string }[]>();
  for (const d of taken) {
    if (!d.project) continue;
    const list = elsewhere.get(d.clientId) ?? [];
    list.push({ id: d.id, name: d.name, projectId: d.project.id, projectName: d.project.name });
    elsewhere.set(d.clientId, list);
  }

  const byClient = new Map<string, DealChoice[]>();
  for (const d of forClients) {
    const list = byClient.get(d.clientId) ?? [];
    list.push(d);
    byClient.set(d.clientId, list);
  }

  return { byClient, recent, elsewhere };
}
