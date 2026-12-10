import { db } from "@/lib/db";
import { calendarSyncFrom } from "@/lib/google/sync";
import type { SkippedRow, UnmappedRow } from "./UnmappedDomains";

export interface NotMatchedPanel {
  /** everyone: the admin's whole-team view. mine: one person's own calendar. */
  scope: "everyone" | "mine";
  rows: UnmappedRow[];
  skipped: SkippedRow[];
  skippedTotal: number;
  /** Meetings behind the rows - the number in the panel's heading. */
  total: number;
}

/**
 * What the "not shown" panel on Meetings has to say, and to whom.
 *
 * An admin sees the whole team's list, as before: the sync's own tally of
 * unmatched domains across every calendar.
 *
 * Everybody else sees the same panel cut down to their own calendar. It used
 * to be admin-only, on the grounds that attaching a domain changes what
 * everybody sees - true, but the person who knows that autorabit.com is a
 * client is the person who had the call, and they had no way to say so.
 * Their own meetings are the ones they can vouch for, so those are the ones
 * they are shown, and the actions behind the buttons check the same thing.
 *
 * For them the unmatched meetings are not hidden - a non-admin keeps every
 * call, filed as internal - so the list is built from their meetings marked
 * noClient, narrowed to the domains the sync still counts as unmatched (which
 * drops partners, mail providers, ignored domains and anything attached since).
 */
export async function notMatchedPanel(userId: string, admin: boolean): Promise<NotMatchedPanel> {
  if (admin) {
    const [unmapped, skipped, skippedTotal] = await Promise.all([
      // What the last sync passed over. This is the answer to "my call from
      // the 2nd isn't here" — the sync only keeps a meeting when somebody in
      // the invite is on a client's domain, and until now it never said so.
      db.unmappedDomain.findMany({
        orderBy: [{ meetings: "desc" }, { domain: "asc" }],
        take: 25,
      }),
      // The passed-over meetings by name. A company-level list cannot name a
      // meeting that had no company in it, and that is the one people hunt for.
      db.skippedMeeting.findMany({
        orderBy: { startsAt: "desc" },
        take: 40,
        select: {
          title: true,
          startsAt: true,
          reason: true,
          code: true,
          user: { select: { name: true } },
        },
      }),
      db.skippedMeeting.count(),
    ]);

    const rows = unmapped.map((u) => ({
      domain: u.domain,
      meetings: u.meetings,
      hosted: null,
      example: u.example,
      people: u.people,
      archivedClientId: u.archivedClientId,
      archivedClientName: u.archivedClientName,
    }));

    return {
      scope: "everyone",
      rows,
      skipped: skipped.map((m) => ({
        title: m.title,
        startsAt: m.startsAt,
        reason: m.reason,
        code: m.code,
        personName: m.user.name,
      })),
      skippedTotal,
      total: skippedTotal || rows.reduce((sum, r) => sum + r.meetings, 0),
    };
  }

  const from = await calendarSyncFrom();

  const [kept, skipped, skippedTotal, passedOver] = await Promise.all([
    db.meeting.findMany({
      where: {
        userId,
        noClient: true,
        externalDomains: { isEmpty: false },
        startsAt: { gte: from },
      },
      orderBy: { startsAt: "desc" },
      select: { id: true, title: true, externalDomains: true, isOrganizer: true },
    }),
    db.skippedMeeting.findMany({
      where: { userId },
      orderBy: { startsAt: "desc" },
      take: 40,
      select: { title: true, startsAt: true, reason: true, code: true },
    }),
    db.skippedMeeting.count({ where: { userId } }),
    // A person whose role changed, or an admin's old rows: their unmatched
    // meetings were passed over rather than kept. Same domains, same fix.
    db.skippedMeeting.findMany({
      where: { userId, code: "no-client", startsAt: { gte: from } },
      orderBy: { startsAt: "desc" },
      select: { id: true, title: true, externalDomains: true },
    }),
  ]);

  const meetings = [
    ...kept,
    ...passedOver.map((m) => ({ ...m, isOrganizer: false })),
  ];

  const byDomain = new Map<
    string,
    { meetings: Set<string>; hosted: number; example: string | null }
  >();
  for (const m of meetings) {
    for (const d of new Set(m.externalDomains)) {
      const seen = byDomain.get(d) ?? { meetings: new Set<string>(), hosted: 0, example: null };
      seen.meetings.add(m.id);
      if (m.isOrganizer) seen.hosted += 1;
      // Newest first, so the first real title is the most recent call.
      if (!seen.example && m.title && m.title !== "(no title)") seen.example = m.title;
      byDomain.set(d, seen);
    }
  }

  // The sync's list is the authority on what is still unmatched: it has
  // already left out partners, mail providers and ignored domains, and a
  // domain attached a minute ago is gone from it before any re-sync.
  const open =
    byDomain.size === 0
      ? []
      : await db.unmappedDomain.findMany({
          where: { domain: { in: [...byDomain.keys()] } },
          select: { domain: true, archivedClientId: true, archivedClientName: true },
        });

  const rows: UnmappedRow[] = open
    .map((u) => {
      const seen = byDomain.get(u.domain)!;
      return {
        domain: u.domain,
        meetings: seen.meetings.size,
        hosted: seen.hosted,
        example: seen.example,
        people: [],
        archivedClientId: u.archivedClientId,
        archivedClientName: u.archivedClientName,
      };
    })
    .sort(
      (a, b) =>
        b.meetings - a.meetings || (b.hosted ?? 0) - (a.hosted ?? 0) || a.domain.localeCompare(b.domain),
    )
    .slice(0, 25);

  // Meetings, not domain-rows: a call with two unmatched companies in it is
  // still one call.
  const listed = new Set(open.map((u) => u.domain));
  const total = meetings.filter((m) => m.externalDomains.some((d) => listed.has(d))).length;

  return {
    scope: "mine",
    rows,
    skipped: skipped.map((m) => ({ ...m, personName: null })),
    skippedTotal,
    total,
  };
}
