import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { dayInZone, dayStart } from "@/lib/dates";
import {
  getMeetingSummary,
  getRecording,
  listPastMeetings,
  listZoomUsers,
  zoomConfigured,
  zoomDownload,
  ZoomError,
  type ZoomPastMeeting,
} from "@/lib/zoom/client";
import { pickTranscript, type TranscriptPick } from "@/lib/zoom/files";
import { readFromZoomSummary } from "@/lib/zoom/zoom-summary";
import { parseVtt } from "@/lib/zoom/commitments";
import { buildNameIndex, type NameIndex } from "@/lib/commitments/owner";
import {
  promisedDate,
  promisedWhen,
  vetActionItems,
  type Person,
} from "@/lib/commitments/pipeline";
import { planReading } from "@/lib/commitments/reread";
import {
  aiConfigured,
  readTranscript,
  renderSummary,
  type AiActionItem,
  type AiRead,
} from "@/lib/ai/summarise";
import { buildWeights, matchMeeting, type MatchCandidate } from "@/lib/google/match";
import { isPrivateCall } from "@/lib/zoom/private";
import { orgTimezone } from "@/lib/google/sync";
import { queueSince, recentLabel, recentSince, recentWindow } from "@/lib/recency";
import {
  giveUpReading,
  knownNoClient,
  legacySeen,
  rememberNoClient,
  retryWithoutWriteUp,
  tooOldToWriteUp,
  waitingToRetry,
} from "@/lib/zoom/retry";
import { DEFAULT_SYNC_FROM, WINDOW_KEYS, parseWindow, sinceOf } from "@/lib/window";

export const ZOOM_FROM_KEY = WINDOW_KEYS.zoom;

export const DEFAULT_ZOOM_FROM = DEFAULT_SYNC_FROM;

/** How far back Zoom is read. A date, or a number of days - see lib/window. */
export async function zoomSyncFrom(): Promise<Date> {
  const row = await db.appSetting.findUnique({ where: { key: ZOOM_FROM_KEY } });
  return sinceOf(parseWindow(row?.value, DEFAULT_ZOOM_FROM));
}

/**
 * How far back a call is still worth writing up.
 *
 * Separate from the sync window on purpose. Every call in the window still
 * gets its real duration and its project match - that is what the timesheet
 * needs, and it costs one cheap API call. A write-up costs a model reading
 * an hour of conversation, and a write-up of something that happened six
 * weeks ago is rarely read by anyone.
 *
 * Rolling, not a fixed date: "the last seven days" stays true tomorrow. The
 * same number governs how long a suggestion stays on My work - see
 * src/lib/recency.ts.
 */
export const transcriptWindowSince = recentSince;
export const transcriptWindowLabel = recentLabel;

export interface ZoomOutcome {
  people: number;
  /** Zoom calls seen in the window. */
  seen: number;
  /** Existing calendar meetings given their real duration. */
  timed: number;
  /** Zoom calls that were never on a calendar and are now suggestions. */
  created: number;
  /** Calls skipped: no client in the room. */
  skipped: number;
  /** Calls left alone because the calendar event was marked private. */
  private: number;
  /** Set when AI Companion couldn't be used and the weaker rules ran. */
  summaryNote?: string;
  /** Commitments that came from Zoom's summary rather than the transcript. */
  fromSummary: number;
  /** Transcripts found but left for the next run, to keep this one quick. */
  transcriptsLeft: number;
  /** Calls too old to be worth writing up, passed over deliberately. */
  tooOld: number;
  /** Transcripts read for commitments. */
  transcripts: number;
  /**
   * Calls that couldn't be read for a reason somebody can fix - a refused
   * scope, a download Zoom wouldn't serve, a transcript still processing.
   * Left unread deliberately, so they come back once it's sorted.
   */
  retryable: number;
  /**
   * Calls whose reading kept failing, now given up on: out of tries, or out
   * of My work's window. Each says why on the call.
   */
  gaveUp: number;
  commitments: number;
  failed: { name: string; error: string }[];
}

/** The same candidate list the calendar matcher uses. */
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
      tasks: { where: { status: { not: "DONE" } }, select: { id: true, name: true } },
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
 * Pull what Zoom knows and fold it into the meetings OneSpace already has.
 *
 * Three jobs, in order of how much they're worth:
 *
 *   1. Real durations. A 60-minute booking that ran 43 minutes is 43 minutes
 *      of billable time. The calendar cannot know this and has been wrong
 *      about every short call since the day it was switched on.
 *   2. Commitments. The transcript is read once, the promises RevOptics people
 *      made are lifted out, and the transcript is not kept.
 *   3. Calls that never touched a calendar - instant meetings, dials into a
 *      personal room - which the calendar sync can't see at all.
 */
/**
 * How long one sync may spend reading transcripts, and one call within it.
 *
 * A count was the wrong unit. "Five transcripts" is a couple of minutes when
 * a read takes twenty seconds and a quarter of an hour when it takes three -
 * and how long a read takes is a property of the model, the effort and the
 * length of the call, none of which the number five knows about. Raising
 * max_tokens so a write-up would fit turned five into long enough that the
 * browser gave up first, and the person got "an unexpected response was
 * received from the server".
 *
 * So: a deadline. When it passes, whatever is left is counted and reported
 * rather than started, and the caller gets an answer. The cron doesn't get a
 * bigger number, it gets more goes - it calls again while anything is left,
 * so each request stays short and a six-week backlog still clears in one
 * night.
 */
const BUDGET = {
  // A button somebody is watching.
  //
  // Was 100 seconds, with a single call allowed 85 of them. That is longer
  // than several things between the browser and this process are willing to
  // wait, and when one of them gives up first the reply never arrives - the
  // page says "an unexpected response was received from the server", which
  // reads as a crash and is really a clock. Under a minute, so the answer
  // comes back whatever else is in the way. The heavy calls are the nightly
  // job's work, and it has seven times as long.
  interactive: { totalMs: 55_000, callMs: 45_000, capMs: 55_000 },
  // Nobody is watching — but the gateway in front of this app is, and it
  // gave up long before seven minutes were up. The cron log read
  // "zoom failed (502): (no body)" every single night, which is a proxy
  // hanging up rather than anything here refusing. The cron already loops
  // until the backlog is empty, so a short budget costs nothing but an extra
  // round trip and is the difference between running and not running at all.
  //
  // `totalMs` is for reading, and starts once every call has been walked;
  // `capMs` is the whole request, walk included, and stays under the cron's
  // own 150-second limit. The reading clock used to start with the request,
  // so the walk - every call of every person since the sync window opened -
  // spent it, and the people the walk reached last were never read at all.
  background: { totalMs: 90_000, callMs: 60_000, capMs: 120_000 },
} as const;

/**
 * The least time worth starting a call's read in.
 *
 * Below this the download alone can use the remainder, so the model never
 * runs and the work is thrown away. Better to leave the call for the next
 * run, which starts with a full budget.
 */
const MIN_READ_MS = 20_000;

/** A call the walk found that wants reading, kept for the reading phase. */
interface ToRead {
  zm: ZoomPastMeeting;
  row: NonNullable<Awaited<ReturnType<typeof db.meeting.findFirst>>>;
}

export async function syncZoom(options?: {
  userId?: string;
  from?: Date;
  to?: Date;
  /** The nightly cron, which nobody is waiting on. */
  background?: boolean;
}): Promise<ZoomOutcome> {
  const budget = options?.background ? BUDGET.background : BUDGET.interactive;
  const started = Date.now();

  const [writeWindow, windowLabel] = await Promise.all([
    recentWindow(),
    transcriptWindowLabel(),
  ]);
  const outcome: ZoomOutcome = {
    people: 0,
    seen: 0,
    timed: 0,
    created: 0,
    skipped: 0,
    private: 0,
    transcripts: 0,
    transcriptsLeft: 0,
    tooOld: 0,
    retryable: 0,
    gaveUp: 0,
    commitments: 0,
    fromSummary: 0,
    failed: [],
  };

  if (!zoomConfigured()) {
    throw new Error("Zoom isn't connected yet - add the Server-to-Server OAuth credentials in Railway.");
  }

  summaryNote = null;

  // Which day a promise was made on depends on the zone the call was in.
  const zone = await orgTimezone();

  // Commitments found before dates existed have none. Reading them out of
  // the sentence costs nothing and is the difference between the day view
  // working on the first run and every row reading "no date given".

  const people = await db.user.findMany({
    where: { isActive: true, ...(options?.userId ? { id: options.userId } : {}) },
    select: { id: true, name: true, email: true },
    orderBy: { name: "asc" },
  });
  if (people.length === 0) return outcome;

  const allUsers = await db.user.findMany({ select: { name: true, email: true } });
  const ourDomains = new Set(
    allUsers.map((u) => u.email.split("@")[1]?.toLowerCase()).filter(Boolean) as string[],
  );
  const named = await peopleMatcher();

  const clientByDomain = new Map(
    (
      await db.clientDomain.findMany({
        select: { domain: true, client: { select: { name: true } } },
      })
    ).map((d) => [d.domain, d.client.name]),
  );

  const partnerDomains = new Map(
    (
      await db.partnerDomain.findMany({
        select: { domain: true, partner: { select: { name: true } } },
      })
    ).map((d) => [d.domain, d.partner.name]),
  );

  const candidates = await loadCandidates();
  const weights = buildWeights(candidates);

  // Whose call it is, for the summariser. Knowing the client is the
  // difference between "chase the sandbox access" and "chase the sandbox
  // access with Pindrop's IT team".
  const clientByProject = new Map(
    candidates.map((c) => [c.projectId, c.clientName]),
  );
  const clientOf = (projectId: string | null | undefined) =>
    (projectId ? clientByProject.get(projectId) : null) ?? null;

  const from = options?.from ?? (await zoomSyncFrom());
  // How far back a call without a write-up is retried: My work's window.
  const retrySince = await queueSince();
  const to = options?.to ?? new Date();

  let zoomUsers;
  try {
    zoomUsers = await listZoomUsers();
  } catch (e) {
    throw new Error(e instanceof ZoomError ? e.message : "Couldn't list Zoom users.");
  }
  const zoomIdByEmail = new Map(zoomUsers.map((u) => [u.email, u.id]));

  // ------------------------------------------------------------ the walk
  //
  // Every call is matched, timed and judged first; nothing is read until
  // the walk is done. Reading used to happen inside the walk, on one clock
  // shared with it, so the walk itself ate the budget: people were taken
  // alphabetically, and once walking the first few had used the time, the
  // calls of everybody after them were put off on every pass, every night,
  // until they aged out. Only "Read this call now" ever reached them.
  const toRead: ToRead[] = [];

  for (const person of people) {
    const zoomUserId = zoomIdByEmail.get(person.email.toLowerCase());
    if (!zoomUserId) continue; // Not a Zoom user; nothing to read.

    let meetings: ZoomPastMeeting[];
    try {
      meetings = await listPastMeetings(zoomUserId, from, to);
    } catch (e) {
      outcome.failed.push({
        name: person.name,
        error: e instanceof ZoomError ? e.message : "Couldn't read their Zoom meetings.",
      });
      continue;
    }
    outcome.people += 1;

    // Meetings on this person's calendar marked private, as the calendar
    // sync last saw them. Their calls are neither imported nor read.
    const privates = await db.skippedMeeting.findMany({
      where: { userId: person.id, code: "private" },
      select: { googleId: true, zoomMeetingId: true, startsAt: true },
    });

    for (const zm of meetings) {
      outcome.seen += 1;
      const startsAt = new Date(zm.start_time);
      if (Number.isNaN(startsAt.getTime())) continue;

      // One call must not take the run down with it. Marcus's sync failed
      // outright on a unique-constraint violation, so nothing synced at all -
      // two hundred calls lost to one bad row. Whatever goes wrong with a
      // single call is now that call's problem.
      try {

      // Find the calendar meeting this call belongs to.
      //
      // In tiers, and the order is what stops a recurring call colliding
      // with itself. A weekly meeting keeps one Zoom meeting id across every
      // sitting and gets a fresh UUID each time, so matching on the id alone
      // matches every occurrence. The old query put the UUID and the id in
      // one OR and took whichever row started earliest, which meant this
      // sitting's UUID could be written onto last week's row - and last
      // week's row already held last week's UUID, so the write hit the
      // (userId, zoomUuid) unique index and took the whole sync down with a
      // raw database error.
      let row = await findMeetingFor(person.id, zm, startsAt);

      if (
        privates.length > 0 &&
        isPrivateCall(
          { zoomMeetingId: String(zm.id), startsAt },
          privates,
          row,
          ID_WINDOW_MS,
        )
      ) {
        outcome.private += 1;
        continue;
      }

      if (row) {
        // First sight, for a meeting from before zoomSeenAt was kept: when
        // to take it as seen, and whether it is one the sync passed over as
        // too old only because it never got to it (lib/zoom/retry).
        const legacy = row.zoomSeenAt ? null : legacySeen(row, retrySince);

        // Never touch a meeting somebody has already ruled on, beyond
        // recording what Zoom knows about it.
        row = await db.meeting.update({
          where: { id: row.id },
          data: {
            zoomUuid: zm.uuid,
            zoomMeetingId: String(zm.id),
            actualMinutes: zm.duration,
            ...(legacy ? { zoomSeenAt: legacy.seenAt } : {}),
            ...(legacy?.requeue ? { transcriptReadAt: null, transcriptNote: null } : {}),
          },
        });
        outcome.timed += 1;
      } else {
        // Asked about already and nobody's client was on it. Nothing is
        // stored for these, so without this every pass asked Zoom again.
        if (knownNoClient(zm.uuid)) {
          outcome.skipped += 1;
          continue;
        }

        // A call with no calendar event. Same rule as everywhere else: it
        // only becomes a suggestion if a client was in the room, which means
        // asking Zoom who was actually on it.
        const emails = await participantEmails(zm.uuid);
        const externalDomains = [
          ...new Set(
            emails
              .map((e) => e.split("@")[1]?.toLowerCase())
              .filter((d): d is string => Boolean(d) && !ourDomains.has(d)),
          ),
        ];
        if (!externalDomains.some((d) => clientByDomain.has(d))) {
          rememberNoClient(zm.uuid);
          outcome.skipped += 1;
          continue;
        }

        const match = matchMeeting(
          {
            title: zm.topic,
            externalDomains,
            organizerEmail: zm.host_email?.toLowerCase() ?? null,
            userId: person.id,
          },
          candidates,
          weights,
          partnerDomains,
        );

        row = await db.meeting.create({
          data: {
            userId: person.id,
            source: "ZOOM",
            zoomUuid: zm.uuid,
            zoomMeetingId: String(zm.id),
            zoomSeenAt: new Date(),
            title: zm.topic || "(Zoom meeting)",
            startsAt,
            endsAt: new Date(startsAt.getTime() + zm.duration * 60_000),
            minutes: zm.duration,
            actualMinutes: zm.duration,
            organizerEmail: zm.host_email?.toLowerCase() ?? null,
            isOrganizer: zm.host_email?.toLowerCase() === person.email.toLowerCase(),
            attendees: emails.map((email) => ({
              email,
              name: null,
              responseStatus: null,
              self: false,
            })) as unknown as Prisma.InputJsonValue,
            externalDomains,
            suggestedClientId: match.clientId,
            suggestedProjectId: match.projectId,
            projectId: match.projectId,
            taskId: match.taskId,
            matchReason: `${match.reason} Not on anyone's calendar - Zoom only.`,
            confidence: match.confidence,
          },
        });
        outcome.created += 1;
      }

      // The recording, and the promises inside it. Read once per meeting: a
      // transcript doesn't change, and re-reading would raise every
      // commitment again after someone had dismissed it.
      //
      // A call read by a version of this code that stored neither a write-up
      // nor a reason. Every path today leaves one or the other, so both
      // missing means the read happened before they existed - and the sync
      // never looks at a read call again, which is why fifteen calls from
      // this week sat there while opening any one of them by hand worked
      // first time. Treated as unread, once: the next read leaves a summary
      // or a reason, so it cannot come round again.
      const readButEmpty =
        row.transcriptReadAt !== null &&
        row.summary === null &&
        row.transcriptNote === null;
      // A recent call read before without a write-up, retried once a day
      // (lib/zoom/retry) - before this, a call marked read was never looked
      // at again, and only "Read this call now" could rescue it.
      const retryNow = retryWithoutWriteUp(row, retrySince);
      const unread = row.transcriptReadAt === null || readButEmpty || retryNow;
      // A reading that failed in a way worth retrying waits - longer after
      // each failure (lib/zoom/retry). Without this a call whose answer won't
      // parse is downloaded and sent to Claude again on every pass.
      const failedRecently = waitingToRetry(row);
      // ...and is given up on once its tries run out or it leaves My work's
      // window, rather than tried for ever.
      const giveUp =
        row.transcriptReadAt === null
          ? giveUpReading(row, row.transcriptNote, retrySince)
          : null;

      if (
        unread &&
        tooOldToWriteUp(startsAt, row.zoomSeenAt ?? new Date(), writeWindow)
      ) {
        // Already outside the write-up window when the sync first saw it -
        // a backfill, not a call it fell behind on. Checked before anything
        // is asked of Zoom, so passing over a backlog costs nothing. Marked
        // read so it stops being offered as work the sync still owes - it
        // doesn't, and saying it does would leave "197 transcripts still to
        // read" on the screen forever.
        await db.meeting.update({
          where: { id: row.id },
          data: {
            transcriptReadAt: new Date(),
            transcriptNote: `Write-ups only cover calls ${windowLabel}, and this one was already older than that when OneSpace first saw it on Zoom, so it wasn't read. Use "Read this call now" if you want it after all.`,
          },
        });
        outcome.tooOld += 1;
      } else if (unread && giveUp) {
        await db.meeting.update({
          where: { id: row.id },
          data: { transcriptReadAt: new Date(), transcriptFailedAt: null, transcriptNote: giveUp },
        });
        outcome.gaveUp += 1;
      } else if (unread && failedRecently) {
        outcome.retryable += 1;
      } else if (unread) {
        toRead.push({ zm, row });
      }
      } catch (e) {
        outcome.failed.push({
          name: zm.topic || "a Zoom call",
          error: e instanceof Error ? e.message : "Couldn't read this call.",
        });
      }
    }
  }

  // --------------------------------------------------------- the reading
  //
  // Newest first, across everybody. The budget is finite, and yesterday's
  // call is the one somebody is waiting on; last month's can wait a pass.
  toRead.sort((a, b) => b.row.startsAt.getTime() - a.row.startsAt.getTime());

  // The reading clock starts now, but the request as a whole never runs past
  // its cap - see BUDGET.
  const deadline = Math.min(Date.now() + budget.totalMs, started + budget.capMs);

  for (const { zm, row } of toRead) {
    if (deadline - Date.now() < MIN_READ_MS) {
      // Not just "is there time left" but "is there enough". Starting a
      // read with eight seconds to go spends the download and gets nothing
      // for it, and the call is left exactly as it was - the worst of both.
      outcome.transcriptsLeft += 1;
      continue;
    }

    try {
      const found = await readCommitments(
        zm.uuid,
        named,
        onTheCall(row, named),
        {
          title: row.title,
          when: row.startsAt,
          client: clientOf(row.projectId ?? row.suggestedProjectId),
          team: named.names,
        },
        // Never more than what is left of the request's own budget.
        Math.min(budget.callMs, Math.max(5_000, deadline - Date.now())),
      );
      const stored = await storeRead(
        {
          id: row.id,
          userId: row.userId,
          startsAt: row.startsAt,
          projectId: row.projectId,
          suggestedProjectId: row.suggestedProjectId,
          transcriptAttempts: row.transcriptAttempts,
        },
        found,
        zone,
        retrySince,
      );
      // The budget exists to bound how long the model spends, so only a
      // real read counts against it. A call with no recording costs one
      // cheap API call and shouldn't push a readable one into tomorrow.
      if (found.didRead) outcome.transcripts += 1;
      if (found.retry) outcome.retryable += 1;
      if (stored.gaveUp) outcome.gaveUp += 1;
      outcome.commitments += found.commitments.length;
      if (found.fromSummary) outcome.fromSummary += 1;
    } catch (e) {
      outcome.failed.push({
        name: zm.topic || "a Zoom call",
        error: e instanceof Error ? e.message : "Couldn't read this call.",
      });
    }
  }

  if (summaryNote) outcome.summaryNote = summaryNote;
  return outcome;
}

/**
 * Who on the call is one of ours, and which one.
 *
 * Transcript speaker names are Zoom display names, which rarely match a
 * OneSpace record exactly. The matching itself - full name, first-plus-last,
 * a first name only one of ours has - lives in lib/commitments/owner, where
 * it can be tested.
 */
export interface People {
  /** Which of ours a name refers to - id, null when ambiguous, undefined when nobody. */
  index: NameIndex;
  /** Everyone's full name, so Claude can name an owner exactly. */
  names: string[];
  /** Active OneSpace people. */
  people: Person[];
  /** Which of ours an email address belongs to. */
  byEmail: Map<string, string>;
}

async function peopleMatcher(): Promise<People> {
  const users = await db.user.findMany({
    where: { isActive: true },
    select: { id: true, name: true, email: true },
    orderBy: { name: "asc" },
  });
  return {
    index: buildNameIndex(users),
    names: users.map((u) => u.name),
    people: users.map((u) => ({ id: u.id, name: u.name })),
    byEmail: new Map(users.map((u) => [u.email.toLowerCase(), u.id])),
  };
}

/**
 * The OneSpace people known to have been on a call: its host, and anyone
 * invited by email. Speakers are added once the transcript is read.
 */
function onTheCall(
  meeting: { userId: string; attendees: Prisma.JsonValue },
  people: People,
): Set<string> {
  const ids = new Set<string>([meeting.userId]);
  if (Array.isArray(meeting.attendees)) {
    for (const a of meeting.attendees) {
      const email =
        a && typeof a === "object" && "email" in a && typeof a.email === "string"
          ? a.email.toLowerCase()
          : null;
      const id = email ? people.byEmail.get(email) : undefined;
      if (id) ids.add(id);
    }
  }
  return ids;
}


/**
 * Write what a read produced onto the meeting.
 *
 * Shared by the sync and by reading one call on demand, so the two can't
 * drift into storing different things.
 */
async function storeRead(
  meeting: {
    id: string;
    userId: string;
    startsAt: Date;
    projectId: string | null;
    suggestedProjectId: string | null;
    transcriptAttempts: number;
  },
  found: Read,
  zone: string,
  /** My work's window: a failing call older than this isn't tried again. */
  retrySince: Date,
): Promise<{ gaveUp: string | null }> {
  // A failure worth retrying is one more try used. Once they run out - or
  // the call has left My work's window - it is settled with a note saying
  // so, rather than tried again for ever (lib/zoom/retry).
  const attempts = found.retry ? meeting.transcriptAttempts + 1 : 0;
  const gaveUp = found.retry
    ? giveUpReading({ startsAt: meeting.startsAt, transcriptAttempts: attempts }, found.note ?? null, retrySince)
    : null;
  const waiting = found.retry && !gaveUp;

  await db.$transaction(async (tx) => {
    await tx.meeting.update({
      where: { id: meeting.id },
      data: {
        recordingUrl: found.recordingUrl ?? undefined,
        // Only when it really was read, or given up on. Marking a call read
        // after a refused scope or a failed download would bury it: the sync
        // never looks at a read call again, so the transcript would stay
        // unread long after the thing blocking it had been fixed.
        transcriptReadAt: waiting ? undefined : new Date(),
        transcriptNote: gaveUp ?? found.note ?? null,
        // Set while a failure is waiting to be tried again, so the sync
        // spaces the attempts out; cleared by anything that settles it.
        transcriptFailedAt: waiting ? new Date() : null,
        transcriptAttempts: attempts,
        // The summary is what replaces the transcript. It is the only
        // durable record of the call OneSpace keeps.
        summary: found.ai ? renderSummary(found.ai.read) : undefined,
        // Through JSON to satisfy Prisma's Json input type, which won't take
        // an interface with named fields directly.
        summaryJson: found.ai
          ? (JSON.parse(
              JSON.stringify({
                overview: found.ai.read.overview,
                sections: found.ai.read.sections,
                outline: found.ai.read.outline,
                actionItems: found.ai.read.actionItems.map((i) => ({
                  task: i.task,
                  owner: i.owner,
                  ours: i.ours,
                  when: i.when,
                })),
              }),
            ) as Prisma.InputJsonValue)
          : undefined,
        summaryModel: found.ai?.model || undefined,
        summarisedAt: found.ai ? new Date() : undefined,
      },
    });

    // A reading that didn't happen - failed, nothing to read, or only Zoom's
    // own summary (which never yields items) - changes no items. Clearing
    // them first, as this used to, lost every waiting item on the call
    // whenever a re-read then failed.
    if (found.retry || !found.ai || found.fromSummary) return;

    // Merge with what's stored: only the host's own and unidentified items
    // are replaced; a colleague's waiting commitment and every decision stay
    // as they are, and nothing is offered twice. See lib/commitments/reread.
    const stored = await tx.commitment.findMany({
      where: { meetingId: meeting.id },
      select: { id: true, ownerId: true, status: true, suggestedTask: true, text: true },
    });
    const plan = planReading(
      stored.map((s) => ({ ...s, title: s.suggestedTask, quote: s.text })),
      found.commitments,
      meeting.userId,
    );
    if (plan.remove.length > 0) {
      await tx.commitment.deleteMany({
        where: { id: { in: plan.remove }, status: "PENDING" },
      });
    }

    // "by Friday" is read against the day of the call, not against today: a
    // promise made last Tuesday means that Friday, and reading it now would
    // push the deadline out every sync.
    const said = dayInZone(meeting.startsAt, zone);

    for (const c of plan.add) {
      // Only a deadline that was actually given - Claude's isolated timing
      // phrase, read against the day of the call. No phrase, no date: a
      // calculated one would look on My work like a promise to the customer.
      const due = promisedDate(c.when ?? null, said);

      // Never a task on its own. Every item waits on My work for the person
      // who undertook it to say yes or no: a suggestion costs a click, a
      // wrong task on a project plan costs trust in the whole feature.
      await tx.commitment.create({
        data: {
          meetingId: meeting.id,
          source: "AI_SUMMARY",
          text: c.text,
          speaker: c.speaker,
          atSeconds: c.atSeconds,
          suggestedTask: c.suggestedTask.slice(0, 200),
          detail: c.detail ?? null,
          ownerId: c.ownerId,
          ownerUnrecognised: c.ownerUnrecognised,
          dueDate: due,
          dueStated: due !== null,
          fromSummary: false,
        },
      });
    }
  });

  return { gaveUp };
}

/**
 * Read one call, now, whatever it says about having been read already.
 *
 * The sync is the right tool for two hundred calls and the wrong one for
 * checking whether a change worked: it reads five transcripts, takes a
 * minute, and reports in aggregate. This reads exactly the call in front of
 * you and says what happened to it.
 *
 * Pending commitments on the meeting are cleared first, so reading twice
 * doesn't leave the same suggestion sitting there twice. Anything already
 * turned into a task or dismissed is left alone - those are decisions
 * somebody made.
 */
export async function readMeetingNow(meetingId: string): Promise<string> {
  const meeting = await db.meeting.findUnique({
    where: { id: meetingId },
    select: {
      id: true,
      userId: true,
      title: true,
      startsAt: true,
      zoomUuid: true,
      projectId: true,
      suggestedProjectId: true,
      transcriptAttempts: true,
      attendees: true,
      project: { select: { client: { select: { name: true } } } },
    },
  });
  if (!meeting) throw new Error("That meeting is no longer here.");
  if (!meeting.zoomUuid) {
    throw new Error(
      "This meeting has never been matched to a Zoom call, so there's nothing to read. Run Sync Zoom on the meetings list first.",
    );
  }

  summaryNote = null;
  const zone = await orgTimezone();
  const people = await peopleMatcher();

  const found = await readCommitments(
    meeting.zoomUuid,
    people,
    onTheCall(meeting, people),
    {
      title: meeting.title,
      when: meeting.startsAt,
      client: meeting.project?.client?.name ?? null,
      team: people.names,
    },
    BUDGET.interactive.callMs,
  );

  const stored = await storeRead(
    {
      id: meeting.id,
      userId: meeting.userId,
      startsAt: meeting.startsAt,
      projectId: meeting.projectId,
      suggestedProjectId: meeting.suggestedProjectId,
      transcriptAttempts: meeting.transcriptAttempts,
    },
    found,
    zone,
    await queueSince(),
  );
  if (stored.gaveUp) return stored.gaveUp;

  if (found.ai) {
    return `Read by Claude. ${found.ai.read.sections.length} sections, ${found.commitments.length} thing${found.commitments.length === 1 ? "" : "s"} you said you'd do.`;
  }
  if (found.note) return found.note;
  return summaryNote ?? "Nothing to read on this call.";
}

/**
 * How far a calendar event may sit from the Zoom call and still be it.
 *
 * Two windows, because the two signals are worth different amounts. A
 * meeting carrying this call's Zoom id is almost certainly this call even
 * if it started half an hour late, so that one is generous. A meeting with
 * no Zoom id at all is only a guess from the clock, so it has to be close.
 */
const ID_WINDOW_MS = 4 * 60 * 60_000;
const CLOCK_WINDOW_MS = 20 * 60_000;

/**
 * The meeting this Zoom call belongs to, or null for a call with no
 * calendar event behind it.
 *
 * Never returns a row that already belongs to a different sitting. That is
 * the whole point: two sittings of a recurring call are two rows, and the
 * one holding another UUID is not this one however well its clock matches.
 */
async function findMeetingFor(
  userId: string,
  zm: ZoomPastMeeting,
  startsAt: Date,
): Promise<Awaited<ReturnType<typeof db.meeting.findFirst>>> {
  // Exact. This sitting has been seen before, so nothing needs stamping and
  // nothing can collide.
  const exact = await db.meeting.findFirst({
    where: { userId, zoomUuid: zm.uuid },
  });
  if (exact) return exact;

  // Otherwise: an unclaimed row, near enough in time, best one wins. Ordering
  // by start time ascending - which is what this used to do - picks the
  // first occurrence of a recurring series every time, which is right once
  // and wrong for every sitting after it.
  const candidates = await db.meeting.findMany({
    where: {
      userId,
      zoomUuid: null,
      OR: [
        {
          zoomMeetingId: String(zm.id),
          startsAt: {
            gte: new Date(startsAt.getTime() - ID_WINDOW_MS),
            lte: new Date(startsAt.getTime() + ID_WINDOW_MS),
          },
        },
        {
          zoomMeetingId: null,
          startsAt: {
            gte: new Date(startsAt.getTime() - CLOCK_WINDOW_MS),
            lte: new Date(startsAt.getTime() + CLOCK_WINDOW_MS),
          },
        },
      ],
    },
  });

  if (candidates.length === 0) return null;

  const rank = (m: (typeof candidates)[number]) => [
    // A row carrying this call's Zoom id beats one matched on the clock
    // alone, however close the clock is.
    m.zoomMeetingId === String(zm.id) ? 0 : 1,
    Math.abs(m.startsAt.getTime() - startsAt.getTime()),
  ];

  return candidates.sort((a, b) => {
    const [ra, da] = rank(a);
    const [rb, dbb] = rank(b);
    return ra - rb || da - dbb;
  })[0];
}

/** Who was actually on the call, by email. */
async function participantEmails(uuid: string): Promise<string[]> {
  const encoded =
    uuid.startsWith("/") || uuid.includes("//")
      ? encodeURIComponent(encodeURIComponent(uuid))
      : encodeURIComponent(uuid);

  try {
    const { zoomRequest } = await import("@/lib/zoom/client");
    const data = await zoomRequest<{
      participants?: { user_email?: string }[];
    }>(`/report/meetings/${encoded}/participants`, { page_size: 300 });

    return [
      ...new Set(
        (data.participants ?? [])
          .map((p) => p.user_email?.toLowerCase())
          .filter((e): e is string => Boolean(e)),
      ),
    ];
  } catch {
    // No participant report is common on smaller plans. Without it there's no
    // way to know whose call it was, so it stays out.
    return [];
  }
}

/**
 * Claude's action items for one call, through the same checks as every other
 * source (lib/commitments/pipeline): RevOptics', one named owner who was on
 * the call or is named in it, and a quote that is really in the transcript.
 * Whose it is but can't be established is kept for the call's own page, and
 * never put on a personal list.
 */
function callItems(
  items: AiActionItem[],
  cues: ReturnType<typeof parseVtt>,
  text: string,
  people: People,
  present: Set<string>,
): Found[] {
  const there = new Set(present);
  for (const cue of cues) {
    const id = people.index.match(cue.speaker);
    if (id) there.add(id);
  }
  const vetted = vetActionItems(items, people.index, people.people, {
    kind: "call",
    text,
    presentIds: there,
  });
  const found = (i: AiActionItem, ownerId: string | null): Found => ({
    text: i.quote,
    speaker: i.owner,
    atSeconds: 0,
    suggestedTask: i.title,
    when: i.when,
    detail: i.task,
    ownerId,
    ownerUnrecognised: ownerId === null,
  });
  return [
    ...vetted.owned.map((i) => found(i, i.ownerId)),
    ...vetted.unidentified.map(({ item }) =>
      found({ ...item, when: promisedWhen(item.when, item.quote) }, null),
    ),
  ];
}

/** An action item ready to store: what was said, and who undertook it. */
interface Found {
  /** The sentence as said. */
  text: string;
  /** The owner's name as Claude gave it. */
  speaker: string | null;
  atSeconds: number;
  /** The short title. */
  suggestedTask: string;
  /** The timing phrase, when the reader pulled one out. */
  when?: string | null;
  /** The full instruction behind the title. */
  detail?: string | null;
  /** Null, with ownerUnrecognised, when whose it is couldn't be established. */
  ownerId: string | null;
  ownerUnrecognised: boolean;
}

interface Read {
  recordingUrl: string | null;
  commitments: Found[];
  fromSummary: boolean;
  /** Set when Claude read the transcript rather than the rules. */
  ai?: { read: AiRead; model: string; items: AiActionItem[] } | null;
  /**
   * Why there's no write-up, when there isn't one. Kept on the meeting so
   * the answer to "I can see the transcript in Zoom" is on the call itself
   * rather than in a number at the top of the page.
   */
  note?: string | null;
  /**
   * Can this call be usefully looked at again?
   *
   * A call with no cloud recording is settled - looking again next week
   * will find the same nothing, and re-asking Zoom about two hundred of
   * them every sync is how a sync starts taking ten minutes. A refused
   * scope or a transcript Zoom is still processing is not settled: those
   * become readable once somebody fixes the scope or Zoom finishes, so the
   * call is left unread and picked up on a later run.
   */
  retry: boolean;
  /** True when Claude actually read a transcript - the expensive path. */
  didRead: boolean;
}

/**
 * The first reason AI Companion didn't answer, kept once per sync.
 *
 * Reported rather than swallowed: summary-derived next steps are markedly
 * better than anything the transcript rules produce, so a sync quietly
 * falling back for every call is worth knowing about.
 *
 * Reset at the top of syncZoom - the server is long-lived and a note from
 * last week's run appearing on today's would be worse than no note.
 */
let summaryNote: string | null = null;
const note = (reason: string) => {
  if (!summaryNote) summaryNote = reason;
};

/**
 * Read one call: the transcript through Claude, and what was promised on it.
 *
 * The order matters and it used to be the other way round. Zoom's AI
 * Companion next steps, where the plan produces them, used to answer first
 * and return - which meant that on exactly the calls Zoom had summarised,
 * Claude never saw the transcript and no write-up was stored. The whole
 * point of connecting Claude was that every call gets a write-up in
 * OneSpace, so the transcript goes first whenever there is one and Zoom's
 * own summary is the fallback for calls that have none.
 */
async function readCommitments(
  uuid: string,
  people: People,
  /** OneSpace people known to be on the call: host and invitees. */
  present: Set<string>,
  context: { title: string; when: Date; client: string | null; team?: string[] },
  /** How long the model may take on this one call. */
  timeoutMs: number,
): Promise<Read> {
  const nothing = (note: string | null, retry: boolean): Read => ({
    recordingUrl: null,
    commitments: [],
    fromSummary: false,
    note,
    retry,
    didRead: false,
  });

  let recordingUrl: string | null = null;
  let transcript: TranscriptPick = {
    url: null,
    kind: null,
    reason: null,
    processing: false,
  };

  try {
    const rec = await getRecording(uuid);
    if (rec) {
      recordingUrl = rec.share_url ?? null;
      transcript = pickTranscript(rec.recording_files);
    } else {
      transcript = {
        url: null,
        kind: null,
        processing: false,
        reason:
          "This call wasn't recorded to the cloud, so there's no transcript to read. Local recordings stay on the laptop and Zoom can't reach them.",
      };
    }
  } catch (e) {
    // This used to be swallowed whole, which is the bug behind a transcript
    // being visible in Zoom and absent here: a refused scope arrived as
    // silence and came out the other end as "no transcript". A permission
    // problem is fixable and says so, and the call is left to be read again
    // once it's fixed.
    const message = e instanceof ZoomError ? e.message : "Couldn't ask Zoom about this call's recording.";
    const fixable = !(e instanceof ZoomError) || e.status !== 404;
    note(message);
    return nothing(message, fixable);
  }

  // ------------------------------------------------- the transcript, read
  if (transcript.url) {
    const file = await zoomDownload(transcript.url);

    if (!file.text) {
      // A download that failed is not a call without a transcript. Say which
      // it was, and come back to it.
      note(file.reason ?? "Couldn't download the transcript.");
      return { ...nothing(file.reason, true), recordingUrl };
    }

    const cues = parseVtt(file.text);

    let whyNoWriteUp: string | null = null;
    let attemptRetry = false;
    try {
      const text = plainText(cues);
      const attempt = await readTranscript(text, context, timeoutMs);
      if (attempt.read) {
        const read = attempt.read;
        return {
          recordingUrl,
          fromSummary: false,
          note: null,
          retry: false,
          didRead: true,
          ai: { read, model: read.model, items: read.actionItems },
          // Only ours, and only with a named owner. The client's own
          // undertakings are in the summary, where they belong - worth
          // knowing, not RevOptics work. An owner Claude named but OneSpace
          // can't place goes to the host, marked so they can hand it on.
          commitments: callItems(read.actionItems, cues, text, people, present),
        };
      }
      // No write-up, and now we know why rather than falling through in
      // silence. This is the state the Laurel call was left in: a
      // transcript read fine, the old rules ran, and the meeting showed
      // the same empty panel as a call that was never recorded.
      whyNoWriteUp = attempt.reason;
      attemptRetry = attempt.retry;
      if (whyNoWriteUp) note(whyNoWriteUp);
    } catch (e) {
      // A quota or key problem should be visible, not quietly degrade every
      // call to the weaker reader for a month.
      const message = e instanceof Error ? `Claude couldn't read the transcript: ${e.message}` : "Claude couldn't read the transcript.";
      note(message);
      // Worth another go once the key or the quota is sorted out, rather
      // than leaving the call with rule-scraped commitments forever.
      return { ...nothing(message, true), recordingUrl };
    }

    // No write-up, so no action items - never guessed ones from pattern
    // rules. Whether it's tried again depends on why: Claude not connected
    // yet, or an answer that didn't parse, comes round again on a later sync
    // (not straight away - see transcriptFailedAt); a transcript too short to
    // read, too long, or declined would only give the same answer.
    return {
      recordingUrl,
      commitments: [],
      fromSummary: false,
      note: whyNoWriteUp,
      retry: attemptRetry,
      didRead: !attemptRetry,
    };
  }

  // ------------------------------------- no transcript: Zoom's own summary
  try {
    const summary = await getMeetingSummary(uuid);
    const zoomWrite = readFromZoomSummary(summary);

    if (zoomWrite) {
      return {
        recordingUrl,
        // Zoom's next steps are kept in its write-up and never become
        // action items: they mix the client's to-dos in with ours and name
        // nobody, so there's no telling whose they are.
        commitments: [],
        fromSummary: true,
        // Zoom's summary is a write-up. It used to be mined for next steps
        // and thrown away, which left "no write-up" on a call Zoom had
        // already written up - the single most confusing thing in this
        // pipeline, because Zoom's own screen showed a transcript.
        ai: { read: zoomWrite, model: zoomWrite.model, items: [] },
        note:
          "Zoom had no audio transcript for this call, so this write-up is Zoom's own AI Companion summary rather than a full read of the words.",
        retry: false,
        didRead: true,
      };
    }
    // Three outcomes, three different answers, and telling them apart is
    // the whole point of reporting this. AI Companion running and finding
    // nothing to do is a world away from AI Companion not being available -
    // the first means trust the silence, the second means fix your Zoom.
    if (!summary) {
      note("Zoom has no AI Companion summary for those calls - either it wasn't on when they happened, or it isn't on this plan.");
    } else {
      note("AI Companion summarised the call but listed no next steps.");
    }
  } catch (e) {
    // AI Companion isn't on this plan, the scope wasn't granted, or it
    // wasn't on for this call. Not fatal - there was no transcript either
    // way - but which of those it is matters to what comes out.
    note(e instanceof ZoomError ? e.message : "Couldn't read Zoom's summary.");
  }

  return {
    recordingUrl,
    commitments: [],
    fromSummary: false,
    note: transcript.reason,
    // A transcript Zoom is still producing will be there next time; a call
    // that was never recorded will not.
    retry: transcript.processing,
    didRead: !transcript.processing,
  };
}

/** A transcript as running text, with the speaker labels kept. */
function plainText(cues: ReturnType<typeof parseVtt>): string {
  const out: string[] = [];
  let last: string | null = null;
  for (const cue of cues) {
    if (cue.speaker && cue.speaker !== last) {
      out.push(`\n${cue.speaker}: ${cue.text}`);
      last = cue.speaker;
    } else {
      out.push(cue.text);
    }
  }
  return out.join(" ").replace(/[ \t]+/g, " ").trim();
}
