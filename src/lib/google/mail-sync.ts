import "server-only";
import { db } from "@/lib/db";
import { DAY_MS, dayStart } from "@/lib/dates";
import { findThreadIds, getThread, type GmailMessage } from "@/lib/google/gmail";
import { GoogleApiError, GoogleAuthError, googleConfigured } from "@/lib/google/auth";
import { buildWeights, matchMeeting, type MatchCandidate } from "@/lib/google/match";
import { looksLikeRecap, ownWords } from "@/lib/mail/recap";
import { buildNameIndex, type NameIndex } from "@/lib/commitments/owner";
import {
  promisedDate,
  recapSender,
  vetActionItems,
  type Person,
} from "@/lib/commitments/pipeline";
import { sameUndertaking } from "@/lib/commitments/queue";
import { aiConfigured, readRecap } from "@/lib/ai/summarise";
import { claimCutoff, mailNeedsReading } from "@/lib/mail/freshness";

export const MAIL_FROM_KEY = "google.mailFrom";
export const DEFAULT_MAIL_FROM = "2026-08-01";

export async function mailSyncFrom(): Promise<Date> {
  const row = await db.appSetting.findUnique({ where: { key: MAIL_FROM_KEY } });
  return dayStart(row?.value || DEFAULT_MAIL_FROM);
}

/**
 * When the scheduled job last read a mailbox.
 *
 * Kept apart from the threads' own syncedAt, which "Sync my mail" also
 * moves: an inbox can look fresh because somebody pressed the button while
 * the nightly job has been broken for a week. That is how eight days of
 * mail went missing before anybody noticed.
 */
export const MAIL_CRON_KEY = "cron.mail.lastRun";

export async function noteScheduledMailRun(): Promise<void> {
  const value = new Date().toISOString();
  await db.appSetting.upsert({
    where: { key: MAIL_CRON_KEY },
    create: { key: MAIL_CRON_KEY, value },
    update: { value },
  });
}

export async function lastScheduledMailRun(): Promise<Date | null> {
  const row = await db.appSetting.findUnique({ where: { key: MAIL_CRON_KEY } });
  const when = row?.value ? new Date(row.value) : null;
  return when && !Number.isNaN(when.getTime()) ? when : null;
}

/**
 * When each person's mailbox was last read all the way through.
 *
 * The routine sync searches only from here, less a margin, instead of
 * re-reading every client thread since the start date on every run. That
 * full re-read capped itself at 150 threads a person and spent most of its
 * time on threads that hadn't changed; a busy mailbox outgrew it.
 *
 * Moved only when every thread the search found was read, so one Gmail
 * refused is asked for again next time rather than skipped for good.
 */
const MAIL_READ_PREFIX = "mail.read.";

/**
 * How far before the last read each search starts. Mail that arrived while
 * a sync was running, and Gmail's own indexing lag, land inside it.
 */
const READ_OVERLAP_MS = 2 * DAY_MS;

async function lastMailRead(userId: string): Promise<Date | null> {
  const row = await db.appSetting.findUnique({ where: { key: MAIL_READ_PREFIX + userId } });
  const when = row?.value ? new Date(row.value) : null;
  return when && !Number.isNaN(when.getTime()) ? when : null;
}

async function noteMailRead(userId: string, at: Date): Promise<void> {
  const key = MAIL_READ_PREFIX + userId;
  const value = at.toISOString();
  await db.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

/** Whether this person's mailbox is overdue a read, for the page that shows it. */
export async function mailIsStale(userId: string, now = new Date()): Promise<boolean> {
  return mailNeedsReading(await lastMailRead(userId), now);
}

/**
 * When a page last started a background read of each mailbox. Separate from
 * the last complete read: a read that fails moves this and not that, which
 * is what stops a broken mailbox being asked again on every page load.
 */
const MAIL_TRY_PREFIX = "mail.try.";

/**
 * Take the right to read this mailbox in the background now. False when
 * another request took it within the last few minutes.
 *
 * One conditional update, so two tabs opened at once can't both win.
 */
export async function claimMailRefresh(userId: string, now = new Date()): Promise<boolean> {
  const key = MAIL_TRY_PREFIX + userId;
  const value = now.toISOString();

  const taken = await db.appSetting.updateMany({
    where: { key, value: { lt: claimCutoff(now) } },
    data: { value },
  });
  if (taken.count === 1) return true;

  // Nothing updated: either a recent claim exists, or nobody has ever
  // claimed this mailbox. Creating it settles which - the key is unique, so
  // of two first-ever claims only one insert succeeds.
  try {
    await db.appSetting.create({ data: { key, value } });
    return true;
  } catch {
    return false;
  }
}

/** Every person's last complete read, for the admin's "is mail syncing?" table. */
export async function mailReadTimes(): Promise<Map<string, Date>> {
  const rows = await db.appSetting.findMany({
    where: { key: { startsWith: MAIL_READ_PREFIX } },
  });
  const out = new Map<string, Date>();
  for (const row of rows) {
    const when = new Date(row.value);
    if (!Number.isNaN(when.getTime())) out.set(row.key.slice(MAIL_READ_PREFIX.length), when);
  }
  return out;
}

export interface MailSyncOutcome {
  /** Threads Gmail wouldn't hand over, and the first reason it gave. */
  unreadable: number;
  unreadableNote?: string;
  people: number;
  threads: number;
  created: number;
  updated: number;
  /** Threads whose newest message is theirs - the ones that need answering. */
  awaiting: number;
  /** Calendar and autoresponder traffic left out, or cleared out. */
  machine: number;
  /** Recap emails read for action items, and how many those produced. */
  recaps: number;
  commitments: number;
  failed: { name: string; error: string }[];
}

/** The same candidate list the meeting matcher uses. */
async function loadCandidates(): Promise<MatchCandidate[]> {
  const projects = await db.project.findMany({
    where: { status: { in: ["ACTIVE", "ON_HOLD"] } },
    select: {
      id: true,
      name: true,
      ownerId: true,
      client: {
        select: { id: true, name: true, domains: { select: { domain: true } } },
      },
      tasks: {
        where: { status: { not: "DONE" } },
        select: { id: true, name: true },
      },
    },
  });

  return projects.map((p) => ({
    projectId: p.id,
    projectName: p.name,
    clientId: p.client?.id ?? null,
    clientName: p.client?.name ?? null,
    domains: p.client?.domains.map((d) => d.domain) ?? [],
    tasks: p.tasks,
    ownerId: p.ownerId,
  }));
}

/**
 * Pull client mail and turn unanswered threads into work.
 *
 * Only threads touching a mapped client domain are fetched at all. A mailbox
 * with no matching mail is one Gmail is asked a single question about and
 * nothing more.
 */
export async function syncMail(options?: {
  userId?: string;
  /** Read everything since this day, ignoring when each mailbox was last read. */
  from?: Date;
  /** Threads per person per run. */
  limit?: number;
}): Promise<MailSyncOutcome> {
  const outcome: MailSyncOutcome = {
    people: 0,
    threads: 0,
    created: 0,
    updated: 0,
    awaiting: 0,
    machine: 0,
    unreadable: 0,
    recaps: 0,
    commitments: 0,
    failed: [],
  };

  if (!googleConfigured()) {
    throw new Error("Google isn't connected yet - add the service account credentials in Railway.");
  }

  const domainRows = await db.clientDomain.findMany({
    // Archived clients are finished - no new mail is fetched for them. The
    // domains stay on record so un-archiving restores everything at once.
    where: { client: { archivedAt: null } },
    select: { domain: true, clientId: true },
  });
  if (domainRows.length === 0) return outcome;


  const clientByDomain = new Map(domainRows.map((d) => [d.domain, d.clientId]));
  // Who a recap's "Marcus will build the dashboard" means. Once per sync.
  const ours = await db.user.findMany({
    where: { isActive: true },
    select: { id: true, name: true, email: true },
    orderBy: { name: "asc" },
  });
  const team: RecapTeam = {
    index: buildNameIndex(ours),
    names: ours.map((u) => u.name),
    people: ours.map((u) => ({ id: u.id, name: u.name })),
    byEmail: new Map(ours.map((u) => [u.email.toLowerCase(), u])),
    // Claude takes seconds per recap. A sync runs inside one web request,
    // so it reads what fits and leaves the rest for the next sync.
    reads: RECAP_READS_PER_SYNC,
    until: Date.now() + RECAP_SECONDS_PER_SYNC * 1000,
  };
  const domains = domainRows.map((d) => d.domain);

  const people = await db.user.findMany({
    where: { isActive: true, ...(options?.userId ? { id: options.userId } : {}) },
    select: { id: true, name: true, email: true },
    orderBy: { name: "asc" },
  });
  if (people.length === 0) return outcome;

  const allUsers = await db.user.findMany({ select: { email: true } });
  const ourDomains = new Set(
    allUsers
      .map((u) => u.email.split("@")[1]?.toLowerCase())
      .filter((d): d is string => Boolean(d)),
  );

  const candidates = await loadCandidates();
  const weights = buildWeights(candidates);
  // Domains that belong to a partner rather than a customer, so a partner
  // sitting in on a client call doesn't read as a second client.
  const partnerDomains = new Map(
    (
      await db.partnerDomain.findMany({
        select: { domain: true, partner: { select: { name: true } } },
      })
    ).map((d) => [d.domain, d.partner.name]),
  );
  const from = options?.from ?? (await mailSyncFrom());
  const limit = options?.limit ?? 150;

  for (const person of people) {
    // Taken before the search, so anything that arrives while this runs is
    // after it and is found next time.
    const startedAt = new Date();
    const lastRead = options?.from ? null : await lastMailRead(person.id);
    const since = lastRead
      ? new Date(Math.max(from.getTime(), lastRead.getTime() - READ_OVERLAP_MS))
      : from;

    let threadIds: string[];
    try {
      threadIds = await findThreadIds(person.email, domains, since, limit, Boolean(lastRead));
    } catch (e) {
      outcome.failed.push({ name: person.name, error: describe(e) });
      continue;
    }
    outcome.people += 1;
    let refused = 0;
    const read = new Set<string>();

    for (const threadId of threadIds) {
      let thread;
      try {
        thread = await getThread(person.email, threadId);
      } catch (e) {
        refused += 1;
        // One unreadable thread shouldn't cost the rest of the mailbox - but
        // it shouldn't vanish either. Swallowed whole, a missing scope or a
        // rate limit fails every thread and the sync reports nothing wrong
        // at all, which is exactly how the Zoom sync spent a day claiming
        // there were no transcripts.
        outcome.unreadable += 1;
        if (!outcome.unreadableNote) outcome.unreadableNote = describe(e);
        continue;
      }
      if (!thread) continue;

      const messages = thread.messages;
      const newest = messages[messages.length - 1];

      // Calendar invitations, their accept and decline replies, and
      // out-of-office autoresponders. They come from client domains and
      // are addressed to a person, so they look exactly like a thread
      // somebody owes an answer to - and they sit in the inbox at
      // twenty-four days waiting for a reply nobody will ever write.
      //
      // Only when the whole thread is machine mail: an invitation
      // forwarded into a real conversation shouldn't take the conversation
      // with it.
      if (messages.every((m) => m.machine)) {
        // Delete rather than skip, so the ones already stored go too. The
        // sync is the only thing that creates these, so nothing is lost.
        await db.mailThread.deleteMany({
          where: { userId: person.id, gmailThreadId: thread.gmailThreadId },
        });
        outcome.machine += 1;
        continue;
      }

      // Which client this is. Taken across the whole thread, because the
      // newest message is often ours and would otherwise identify nobody.
      const involved = new Set<string>();
      for (const m of messages) {
        for (const address of [m.fromEmail, ...m.toEmails, ...m.ccEmails]) {
          const d = address.split("@")[1]?.toLowerCase();
          if (d && clientByDomain.has(d)) involved.add(d);
        }
      }
      if (involved.size === 0) continue;

      const externalDomains = [...involved];
      const clientIds = new Set(externalDomains.map((d) => clientByDomain.get(d)!));

      const match = matchMeeting(
        {
          title: newest.subject,
          externalDomains,
          organizerEmail: newest.fromEmail,
          userId: person.id,
        },
        candidates,
        weights,
        partnerDomains,
      );

      const fromUs = (address: string) => {
        const d = address.split("@")[1]?.toLowerCase();
        return Boolean(d && ourDomains.has(d));
      };

      // The question the inbox exists to answer: did they speak last?
      const awaitingUs = !fromUs(newest.fromEmail);
      if (awaitingUs) outcome.awaiting += 1;

      const existing = await db.mailThread.findUnique({
        where: {
          userId_gmailThreadId: { userId: person.id, gmailThreadId: thread.gmailThreadId },
        },
        select: { id: true, status: true, lastMessageAt: true, projectId: true, taskId: true },
      });

      // A thread marked done reopens only when the client says something new.
      // Our own reply must not reopen it, and neither must a re-sync.
      const reopened =
        existing?.status === "DONE" &&
        awaitingUs &&
        newest.sentAt.getTime() > existing.lastMessageAt.getTime();

      const data = {
        clientId: clientIds.size === 1 ? [...clientIds][0] : (match.clientId ?? null),
        subject: newest.subject,
        lastFrom: newest.fromEmail,
        lastFromName: newest.fromName,
        lastMessageAt: newest.sentAt,
        snippet: newest.body.slice(0, 300),
        awaitingUs,
        matchReason: match.reason,
        confidence: match.confidence,
        syncedAt: new Date(),
      };

      let rowId: string;
      if (existing) {
        const updated = await db.mailThread.update({
          where: { id: existing.id },
          data: {
            ...data,
            ...(reopened ? { status: "OPEN" as const } : {}),
            // Never overwrite a filing someone made by hand.
            ...(existing.projectId ? {} : { projectId: match.projectId, taskId: match.taskId }),
          },
        });
        rowId = updated.id;
        outcome.updated += 1;
      } else {
        const created = await db.mailThread.create({
          data: {
            userId: person.id,
            gmailThreadId: thread.gmailThreadId,
            projectId: match.projectId,
            taskId: match.taskId,
            ...data,
          },
        });
        rowId = created.id;
        outcome.created += 1;
      }

      await saveMessages(rowId, messages, fromUs);
      const found = await readRecaps(rowId, team);
      read.add(rowId);
      outcome.recaps += found.recaps;
      outcome.commitments += found.items;
      outcome.threads += 1;
    }

    // Recaps the reading budget didn't reach last time. Their threads may
    // have no new mail, and a search for new mail would never bring them
    // back round.
    const backlog = await db.mailThread.findMany({
      where: {
        userId: person.id,
        id: { notIn: [...read] },
        messages: { some: { fromUs: true, recapReadAt: null } },
      },
      select: { id: true },
      orderBy: { lastMessageAt: "desc" },
      take: 50,
    });
    for (const t of backlog) {
      const found = await readRecaps(t.id, team);
      outcome.recaps += found.recaps;
      outcome.commitments += found.items;
    }

    if (refused === 0) await noteMailRead(person.id, startedAt);
  }

  return outcome;
}

/** Who's who, and how much reading this sync has left. */
interface RecapTeam {
  index: NameIndex;
  names: string[];
  people: Person[];
  /** Active OneSpace people by email - how a message's sender is known. */
  byEmail: Map<string, { id: string; name: string }>;
  reads: number;
  until: number;
}

const RECAP_READS_PER_SYNC = 8;
const RECAP_SECONDS_PER_SYNC = 90;
const RECAP_READ_MS = 40_000;

/**
 * RevOptics' action items out of the recaps in a thread.
 *
 * Only mail we sent, and only what it says a RevOptics person will do. A
 * recap usually lists the client's next steps - "Create the field on the Lead
 * object" - and those are theirs to keep, not ours: Claude reads the email
 * and keeps only what the sender, a named colleague, or "our side" took on.
 * Pattern rules used to do this line by line and couldn't tell the two apart;
 * on a hard-wrapped email they also cut items into fragments.
 *
 * Each message is read once and marked. One Claude couldn't read - a timeout,
 * a quota - is left unread and tried again on the next sync.
 */
async function readRecaps(
  threadId: string,
  team: RecapTeam,
): Promise<{ recaps: number; items: number }> {
  const unread = await db.mailMessage.findMany({
    where: { threadId, fromUs: true, recapReadAt: null },
    select: {
      id: true,
      sentAt: true,
      body: true,
      fromEmail: true,
      thread: {
        select: {
          subject: true,
          userId: true,
          client: { select: { name: true } },
        },
      },
    },
    orderBy: { sentAt: "asc" },
    take: 50,
  });

  let recaps = 0;
  let items = 0;

  const markRead = (id: string) =>
    db.mailMessage.update({ where: { id }, data: { recapReadAt: new Date() } });

  for (const message of unread) {
    // Marked read whether or not it was a recap: a message that isn't one
    // now never will be, and re-testing every message on every sync is work
    // that grows with the mailbox.
    if (!looksLikeRecap(message.thread.subject, message.body)) {
      await markRead(message.id);
      continue;
    }

    // Whose words these are: the person who actually sent this message,
    // not whoever's mailbox it was found in. A colleague's recap that you
    // were copied on is theirs. And it's read once, from the sender's own
    // mailbox - the copy in yours is passed over, or the same email would be
    // read twice and its items offered twice.
    const sender = recapSender(message.fromEmail, message.thread.userId, team.byEmail);
    if (!sender) {
      await markRead(message.id);
      continue;
    }

    // Not connected, or this sync's reading time is spent: left unread, so
    // the next sync reads it. Never marked read without having been read.
    if (!aiConfigured()) continue;
    const left = team.until - Date.now();
    if (team.reads <= 0 || left < 10_000) continue;
    team.reads -= 1;

    const text = ownWords(message.body).join("\n");
    let read;
    try {
      read = await readRecap(
        text,
        {
          subject: message.thread.subject,
          sentAt: message.sentAt,
          sender: sender.name,
          client: message.thread.client?.name ?? null,
          team: team.names,
        },
        Math.min(RECAP_READ_MS, left),
      );
    } catch (e) {
      // An API error or a timeout: left unread, tried again next sync.
      console.error("Couldn't read a recap with Claude:", e);
      continue;
    }
    if (read.items === null) {
      // An answer that didn't parse is tried again; one Claude declined, or
      // cut off for length, would only come back the same way.
      if (!read.retry) await markRead(message.id);
      continue;
    }

    // The same checks as a call. In an email the owner has to be the sender
    // or named in it, and anything whose owner can't be established is
    // dropped: an email has no page of its own to hold it for someone.
    const vetted = vetActionItems(read.items, team.index, team.people, {
      kind: "email",
      text,
      presentIds: new Set([sender.id]),
      senderId: sender.id,
    });

    await db.$transaction(async (tx) => {
      await tx.mailMessage.update({
        where: { id: message.id },
        data: { recapReadAt: new Date() },
      });
      if (vetted.owned.length === 0) return;

      // A message read again keeps what somebody already decided about it:
      // nothing already a task or dismissed comes back, reworded or not.
      const decided = await tx.commitment.findMany({
        where: { mailMessageId: message.id, status: { in: ["ACCEPTED", "DISMISSED"] } },
        select: { suggestedTask: true, text: true },
      });
      const fresh = vetted.owned.filter(
        (item) =>
          !decided.some((d) =>
            sameUndertaking(
              { title: item.title, quote: item.quote },
              { title: d.suggestedTask, quote: d.text },
            ),
          ),
      );
      if (fresh.length === 0) return;

      await tx.commitment.createMany({
        data: fresh.map((item) => {
          // Only a deadline that was actually written, read against the day
          // the recap went out. None written, none stored.
          const due = promisedDate(item.when, message.sentAt);
          return {
            mailMessageId: message.id,
            source: "RECAP_EMAIL" as const,
            text: item.quote,
            speaker: item.owner,
            suggestedTask: item.title.slice(0, 200),
            detail: item.task,
            ownerId: item.ownerId,
            ownerUnrecognised: false,
            dueDate: due,
            dueStated: due !== null,
          };
        }),
      });
      items += fresh.length;
    });

    recaps += 1;
  }

  return { recaps, items };
}

async function saveMessages(
  threadId: string,
  messages: GmailMessage[],
  fromUs: (address: string) => boolean,
) {
  // createMany with skipDuplicates rather than one upsert per message: a long
  // thread is fifty rows, forty-nine of which are already there and none of
  // which ever change once sent.
  await db.mailMessage.createMany({
    data: messages.map((m) => ({
      threadId,
      gmailMessageId: m.gmailMessageId,
      fromEmail: m.fromEmail,
      fromName: m.fromName,
      toEmails: m.toEmails,
      ccEmails: m.ccEmails,
      sentAt: m.sentAt,
      // Trimmed: quoted history repeats the whole thread in every reply, and
      // the thread is already here message by message.
      body: trimQuoted(m.body).slice(0, 20_000),
      messageIdHeader: m.messageId,
      referencesHeader: m.references,
      fromUs: fromUs(m.fromEmail),
    })),
    skipDuplicates: true,
  });
}

/**
 * Drop the quoted copy of everything said before.
 *
 * Every reply carries the whole conversation again, so without this a
 * ten-message thread stores the first message ten times and reads as a wall.
 */
export function trimQuoted(body: string): string {
  const lines = body.split("\n");
  const cut = lines.findIndex((line) =>
    /^\s*On .+ wrote:\s*$/.test(line) ||
    /^\s*-{2,}\s*Original Message\s*-{2,}/i.test(line) ||
    /^\s*_{10,}\s*$/.test(line) ||
    /^\s*From:\s.+@/.test(line),
  );
  const kept = cut > 0 ? lines.slice(0, cut) : lines;
  return kept
    .filter((line) => !line.trimStart().startsWith(">"))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function describe(e: unknown): string {
  if (e instanceof GoogleAuthError) return e.message;
  if (e instanceof GoogleApiError) {
    if (e.status === 403) {
      return `${e.message} (the Gmail scope may be missing from the delegation grant)`;
    }
    return e.message;
  }
  return e instanceof Error ? e.message : String(e);
}
