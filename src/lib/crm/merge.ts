import type { Client, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { mergeBlocker, sourceOf } from "@/lib/crm/duplicates";
import { lastAccountsExport } from "@/lib/crm/duplicates-data";

/**
 * Merging one account into another, and undoing it.
 *
 * Everything that points at the merged account is re-pointed at the kept
 * one - projects (and with them their time, meetings and tasks), deals,
 * contacts, email domains, email threads, child accounts, meeting
 * suggestions - and then the merged account is deleted. One transaction, so
 * a failure halfway leaves both accounts exactly as they were.
 *
 * The order matters. Deleting a client deletes its deals and email domains
 * outright, so nothing is deleted until everything has been moved off it.
 */

type Tx = Prisma.TransactionClient;

/** Ids re-pointed at the kept account, by table. Undo moves back exactly these. */
export interface Moved {
  projects: string[];
  deals: string[];
  contacts: string[];
  domains: string[];
  mail: string[];
  children: string[];
  meetings: string[];
  unmapped: string[];
  /// The kept account had the merged one as its parent; deleting it cleared that.
  keptParent: boolean;
}

/**
 * Fields of the kept account that were empty and got the merged account's
 * value. Re-imports overwrite these on a Salesforce account, which is fine:
 * they're there to keep what was typed into OneSpace, not to beat Salesforce.
 */
const FILLABLE = [
  "legalName",
  "website",
  "phone",
  "linkedinUrl",
  "description",
  "industry",
  "employees",
  "annualRevenue",
  "street",
  "city",
  "state",
  "postalCode",
  "country",
  "billingStreet",
  "billingCity",
  "billingState",
  "billingPostalCode",
  "billingCountry",
  "ownerId",
  "partnerId",
  "primaryContactId",
] as const satisfies readonly (keyof Client)[];

/** Per field: what the kept account held before, and what the merge set. */
type Filled = Record<string, { before: unknown; after: unknown }>;

export interface MergeResult {
  ok: boolean;
  message: string;
  mergeId?: string;
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function movedSummary(m: Moved): string {
  const parts = [
    m.projects.length && plural(m.projects.length, "project"),
    m.deals.length && plural(m.deals.length, "deal"),
    m.contacts.length && plural(m.contacts.length, "contact"),
    m.mail.length && plural(m.mail.length, "email thread"),
    m.domains.length && plural(m.domains.length, "domain"),
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "nothing attached";
}

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

export async function mergeAccounts(
  keptId: string,
  mergedId: string,
  by: { id: string; name: string },
): Promise<MergeResult> {
  const lastExport = await lastAccountsExport();

  try {
    return await db.$transaction(
      async (tx) => {
        const [kept, merged] = await Promise.all([
          tx.client.findUnique({ where: { id: keptId } }),
          tx.client.findUnique({ where: { id: mergedId } }),
        ]);
        if (!kept || !merged) {
          return { ok: false, message: "One of those accounts is no longer here - it may already have been merged." };
        }

        // Checked again here, against the rows as they are now, rather than
        // trusting what the page showed when it was loaded.
        const blocked = mergeBlocker(
          { ...kept, source: sourceOf(kept, lastExport) },
          { ...merged, source: sourceOf(merged, lastExport) },
        );
        if (blocked) return { ok: false, message: blocked };

        const moved = await moveEverything(tx, kept.id, merged.id);

        // Fill the kept account's blanks from the merged one, and carry its
        // notes over beneath the kept account's own.
        const filled: Filled = {};
        const data: Record<string, unknown> = {};
        for (const f of FILLABLE) {
          if ((kept[f] === null || kept[f] === undefined) && merged[f] !== null) {
            filled[f] = { before: kept[f], after: merged[f] };
            data[f] = merged[f];
          }
        }
        if (merged.notes?.trim()) {
          const notes = kept.notes?.trim()
            ? `${kept.notes.trim()}\n\nFrom ${merged.name}:\n${merged.notes.trim()}`
            : merged.notes;
          filled.notes = { before: kept.notes, after: notes };
          data.notes = notes;
        }
        // Work still running on the merged account has to keep matching its
        // meetings and mail, and an archived account's domains don't match.
        if (kept.archivedAt && !merged.archivedAt) {
          filled.archivedAt = { before: kept.archivedAt, after: null };
          data.archivedAt = null;
        }

        await tx.client.delete({ where: { id: merged.id } });
        if (Object.keys(data).length > 0) {
          await tx.client.update({ where: { id: kept.id }, data });
        }

        const log = await tx.clientMerge.create({
          data: {
            keptId: kept.id,
            keptName: kept.name,
            mergedId: merged.id,
            mergedName: merged.name,
            mergedSfdcId: merged.sfdcId,
            snapshot: JSON.parse(JSON.stringify(merged)),
            moved: moved as unknown as Prisma.InputJsonValue,
            filled: JSON.parse(JSON.stringify(filled)),
            mergedById: by.id,
            mergedByName: by.name,
          },
        });

        return {
          ok: true,
          message: `Merged ${merged.name} into ${kept.name}: ${movedSummary(moved)}.`,
          mergeId: log.id,
        };
      },
      { timeout: 30_000 },
    );
  } catch (e) {
    return { ok: false, message: `Couldn't merge: ${e instanceof Error ? e.message : String(e)}` };
  }
}

async function moveEverything(tx: Tx, keptId: string, mergedId: string): Promise<Moved> {
  const from = { clientId: mergedId };
  const [projects, deals, contacts, domains, mail, children, meetings, unmapped, kept] =
    await Promise.all([
      tx.project.findMany({ where: from, select: { id: true } }),
      tx.deal.findMany({ where: from, select: { id: true } }),
      tx.contact.findMany({ where: from, select: { id: true } }),
      tx.clientDomain.findMany({ where: from, select: { id: true } }),
      tx.mailThread.findMany({ where: from, select: { id: true } }),
      tx.client.findMany({ where: { parentId: mergedId, id: { not: keptId } }, select: { id: true } }),
      tx.meeting.findMany({ where: { suggestedClientId: mergedId }, select: { id: true } }),
      tx.unmappedDomain.findMany({ where: { archivedClientId: mergedId }, select: { id: true } }),
      tx.client.findUnique({ where: { id: keptId }, select: { parentId: true, name: true } }),
    ]);

  const moved: Moved = {
    projects: ids(projects),
    deals: ids(deals),
    contacts: ids(contacts),
    domains: ids(domains),
    mail: ids(mail),
    children: ids(children),
    meetings: ids(meetings),
    unmapped: ids(unmapped),
    keptParent: kept?.parentId === mergedId,
  };

  const to = { clientId: keptId };
  await tx.project.updateMany({ where: { id: { in: moved.projects } }, data: to });
  await tx.deal.updateMany({ where: { id: { in: moved.deals } }, data: to });
  await tx.contact.updateMany({ where: { id: { in: moved.contacts } }, data: to });
  await tx.clientDomain.updateMany({ where: { id: { in: moved.domains } }, data: to });
  await tx.mailThread.updateMany({ where: { id: { in: moved.mail } }, data: to });
  await tx.client.updateMany({ where: { id: { in: moved.children } }, data: { parentId: keptId } });
  await tx.meeting.updateMany({
    where: { id: { in: moved.meetings } },
    data: { suggestedClientId: keptId },
  });
  await tx.unmappedDomain.updateMany({
    where: { id: { in: moved.unmapped } },
    data: { archivedClientId: keptId, archivedClientName: kept?.name ?? null },
  });
  return moved;
}

// ---------------------------------------------------------------------- undo

/**
 * Put a merged account back, with exactly what was moved off it.
 *
 * Rows added to the kept account since the merge stay where they are, and a
 * row that has been moved somewhere else since is left alone: undo only
 * reverses what the merge did, never anything a person did afterwards.
 */
export async function undoMerge(mergeId: string): Promise<MergeResult> {
  try {
    return await db.$transaction(
      async (tx) => {
        const log = await tx.clientMerge.findUnique({ where: { id: mergeId } });
        if (!log || log.undoneAt) return { ok: false, message: "That merge has already been undone." };

        const snap = log.snapshot as unknown as Client;
        const moved = log.moved as unknown as Moved;
        const filled = log.filled as unknown as Filled;

        const [kept, sameId, sameSfdc, sameName] = await Promise.all([
          tx.client.findUnique({ where: { id: log.keptId } }),
          tx.client.findUnique({ where: { id: log.mergedId }, select: { id: true } }),
          snap.sfdcId
            ? tx.client.findUnique({ where: { sfdcId: snap.sfdcId }, select: { name: true } })
            : null,
          tx.client.findUnique({ where: { name: snap.name }, select: { id: true } }),
        ]);
        if (!kept) return { ok: false, message: `${log.keptName} has been deleted since, so there is nothing to move back from.` };
        if (sameId) return { ok: false, message: `${log.mergedName} is already back.` };
        if (sameSfdc) {
          return {
            ok: false,
            message: `A Salesforce import has already recreated it as ${sameSfdc.name}. Undoing would make a second copy.`,
          };
        }

        // Undo the fills first: the primary contact has to come off the kept
        // account before the restored one can take it back.
        const revert: Record<string, unknown> = {};
        for (const [f, { before, after }] of Object.entries(filled)) {
          const now = (kept as Record<string, unknown>)[f];
          // Only where nobody has changed it since.
          if (JSON.stringify(now) === JSON.stringify(after)) revert[f] = before;
        }
        if (Object.keys(revert).length > 0) {
          await tx.client.update({ where: { id: kept.id }, data: revert });
        }

        const { id, name, ...rest } = snap;
        const primaryTaken =
          rest.primaryContactId &&
          (await tx.client.findUnique({
            where: { primaryContactId: rest.primaryContactId },
            select: { id: true },
          }));
        await tx.client.create({
          data: {
            ...(rest as unknown as Prisma.ClientUncheckedCreateInput),
            id,
            name: sameName ? `${name} (restored)` : name,
            primaryContactId: primaryTaken ? null : rest.primaryContactId,
          },
        });

        const back = { clientId: id };
        const still = (list: string[]) => ({ id: { in: list }, clientId: kept.id });
        await tx.project.updateMany({ where: still(moved.projects), data: back });
        await tx.deal.updateMany({ where: still(moved.deals), data: back });
        await tx.contact.updateMany({ where: still(moved.contacts), data: back });
        await tx.clientDomain.updateMany({ where: still(moved.domains), data: back });
        await tx.mailThread.updateMany({ where: still(moved.mail), data: back });
        await tx.client.updateMany({
          where: { id: { in: moved.children }, parentId: kept.id },
          data: { parentId: id },
        });
        await tx.meeting.updateMany({
          where: { id: { in: moved.meetings }, suggestedClientId: kept.id },
          data: { suggestedClientId: id },
        });
        await tx.unmappedDomain.updateMany({
          where: { id: { in: moved.unmapped }, archivedClientId: kept.id },
          data: { archivedClientId: id, archivedClientName: name },
        });
        if (moved.keptParent && kept.parentId === null) {
          await tx.client.update({ where: { id: kept.id }, data: { parentId: id } });
        }

        await tx.clientMerge.update({ where: { id: log.id }, data: { undoneAt: new Date() } });
        return { ok: true, message: `${name} is back, with what was moved off it.` };
      },
      { timeout: 30_000 },
    );
  } catch (e) {
    return { ok: false, message: `Couldn't undo: ${e instanceof Error ? e.message : String(e)}` };
  }
}
