// Not server-only, for the same reason as deal-data.ts: the page and the CSV
// route both import it, and both are server-side.
import { db } from "@/lib/db";
import { ACCOUNTS_SEEN_KEY } from "@/lib/crm/import";
import type { DupAccount } from "@/lib/crm/duplicates";

/** When the accounts step last ran on a whole Salesforce export, if ever. */
export async function lastAccountsExport(): Promise<Date | null> {
  const row = await db.appSetting.findUnique({ where: { key: ACCOUNTS_SEEN_KEY } });
  const at = row ? new Date(row.value) : null;
  return at && !Number.isNaN(at.getTime()) ? at : null;
}

/**
 * Every account, with what is attached to it.
 *
 * All of them, archived included: an archived "Acme" and a live "Acme Inc"
 * are still a duplicate, and the archived one is usually the one to go.
 * About eleven hundred rows, which is one query and well under a second.
 */
export async function loadDupAccounts(): Promise<DupAccount[]> {
  const rows = await db.client.findMany({
    select: {
      id: true,
      name: true,
      legalName: true,
      website: true,
      accountType: true,
      sfdcId: true,
      sfdcSeenAt: true,
      archivedAt: true,
      createdAt: true,
      domains: { select: { domain: true } },
      _count: { select: { projects: true, deals: true, contacts: true, mail: true } },
    },
  });

  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    legalName: c.legalName,
    website: c.website,
    accountType: c.accountType,
    sfdcId: c.sfdcId,
    sfdcSeenAt: c.sfdcSeenAt,
    archived: c.archivedAt !== null,
    createdAt: c.createdAt,
    domains: c.domains.map((d) => d.domain),
    counts: {
      projects: c._count.projects,
      deals: c._count.deals,
      contacts: c._count.contacts,
      mail: c._count.mail,
    },
  }));
}
