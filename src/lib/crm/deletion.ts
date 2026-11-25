/**
 * Whether an account (a client) can be deleted, and if not, why.
 *
 * Deleting an account used to delete its deals with it - and their product
 * lines, contact roles and files - because the database cascades a client
 * delete onto its deals, and the safety check only looked at projects, time,
 * meetings and email. It predated the CRM.
 *
 * Now anything attached blocks the delete, and the person is pointed at
 * Archive, which keeps everything. The database refuses as well
 * (migration 20261201090000_protect_client_relations), so a bug or a
 * hand-written statement can't do what this check prevents.
 *
 * Pure apart from countClientDependents, which takes the database as an
 * argument so it can be tested without one. No server-only imports: the
 * Clients page uses deletionBlockers to explain itself before anyone clicks.
 */

export interface ClientDependents {
  deals: number;
  dealLines: number;
  contactRoles: number;
  dealFiles: number;
  contacts: number;
  childAccounts: number;
  projects: number;
  timeEntries: number;
  meetings: number;
  mailThreads: number;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Each attached kind of record, named, in the order people care about. */
export function deletionBlockers(c: Partial<ClientDependents>): string[] {
  const out: string[] = [];
  if (c.deals) {
    const parts = [
      c.dealLines ? plural(c.dealLines, "product line") : null,
      c.contactRoles ? plural(c.contactRoles, "contact role") : null,
      c.dealFiles ? plural(c.dealFiles, "file") : null,
    ].filter(Boolean);
    out.push(plural(c.deals, "deal") + (parts.length ? ` (with ${parts.join(", ")})` : ""));
  }
  if (c.contacts) out.push(plural(c.contacts, "contact"));
  if (c.childAccounts) out.push(plural(c.childAccounts, "child account"));
  if (c.projects) out.push(plural(c.projects, "project"));
  if (c.timeEntries) out.push(plural(c.timeEntries, "logged time entry", "logged time entries"));
  if (c.meetings) out.push(plural(c.meetings, "meeting"));
  if (c.mailThreads) out.push(plural(c.mailThreads, "email thread"));
  return out;
}

/** The refusal, naming what is attached and what to do instead. */
export function deletionRefusal(name: string, blockers: string[]): string {
  return `${name} can't be deleted: ${blockers.join(", ")} ${
    blockers.length === 1 ? "is" : "are"
  } attached. Deleting would remove or orphan that history. Archive the account instead - it keeps everything and can be undone.`;
}

type Counter = { count(args: { where: Record<string, unknown> }): Promise<number> };

/** The tables countClientDependents reads. A Prisma client satisfies this. */
export interface DependentsDb {
  deal: Counter;
  dealProduct: Counter;
  dealContactRole: Counter;
  dealFile: Counter;
  contact: Counter;
  client: Counter;
  project: Counter;
  timeEntry: Counter;
  meeting: Counter;
  mailThread: Counter;
}

/** Everything that references this client, directly or through its deals and projects. */
export async function countClientDependents(
  db: DependentsDb,
  clientId: string,
): Promise<ClientDependents> {
  const [
    deals,
    dealLines,
    contactRoles,
    dealFiles,
    contacts,
    childAccounts,
    projects,
    timeEntries,
    meetings,
    mailThreads,
  ] = await Promise.all([
    db.deal.count({ where: { clientId } }),
    db.dealProduct.count({ where: { deal: { clientId } } }),
    db.dealContactRole.count({ where: { deal: { clientId } } }),
    db.dealFile.count({ where: { deal: { clientId } } }),
    db.contact.count({ where: { clientId } }),
    db.client.count({ where: { parentId: clientId } }),
    db.project.count({ where: { clientId } }),
    db.timeEntry.count({ where: { project: { clientId } } }),
    db.meeting.count({ where: { project: { clientId } } }),
    db.mailThread.count({ where: { clientId } }),
  ]);
  return {
    deals,
    dealLines,
    contactRoles,
    dealFiles,
    contacts,
    childAccounts,
    projects,
    timeEntries,
    meetings,
    mailThreads,
  };
}

/** What deleteClientSafely needs beyond counting. */
export interface DeletionDb extends DependentsDb {
  client: Counter & {
    findUnique(args: {
      where: { id: string };
      select: { id: true; name: true };
    }): Promise<{ id: string; name: string } | null>;
    delete(args: { where: { id: string } }): Promise<unknown>;
  };
}

/**
 * The whole decision, in the order it is made: the client exists, the name
 * was typed exactly, and nothing at all is attached. Only then is it deleted
 * (its email domains go with it, and nothing else can).
 */
export async function deleteClientSafely(
  db: DeletionDb,
  id: string,
  typedName: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const client = await db.client.findUnique({
    where: { id },
    select: { id: true, name: true },
  });
  if (!client) return { ok: false, error: "That client is no longer here." };

  // Typing the name is the guard against a misplaced click on a row that
  // looks like the one above it.
  if (typedName.trim() !== client.name) {
    return { ok: false, error: `Type the client's name exactly - ${client.name} - to confirm.` };
  }

  const blockers = deletionBlockers(await countClientDependents(db, id));
  if (blockers.length > 0) return { ok: false, error: deletionRefusal(client.name, blockers) };

  await db.client.delete({ where: { id } });
  return { ok: true };
}
