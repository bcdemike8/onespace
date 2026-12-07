/**
 * Which calls the sync goes back to, and which counts the health panel shows.
 *
 * Pure functions over a meeting's stored fields, so both can be tested.
 */

import { sinceOf, type Window } from "@/lib/window";

/** How long a call waits between automatic attempts at a write-up. */
export const DAILY_RETRY_MS = 20 * 60 * 60 * 1000;

/**
 * Reasons that won't change by trying again, so they're never retried:
 * a transcript too short to read, a reading Claude ran out of room for or
 * declined, a call outside the write-up window on purpose, and a call the
 * sync has already tried and given up on (see giveUpReading).
 */
export const SETTLED_NOTE =
  /^(The transcript for this call is only|Claude ran out of room|Claude declined|Write-ups only cover calls|Stopped trying)/;

export interface StoredCall {
  startsAt: Date;
  transcriptReadAt: Date | null;
  transcriptFailedAt: Date | null;
  summarisedAt: Date | null;
  transcriptNote: string | null;
}

/**
 * A recent call that was looked at but has no write-up - read before Claude
 * was connected, before the transcript existed, before a Zoom permission was
 * fixed. The sync used to skip these for good once they were marked read,
 * so the only way back was clicking "Read this call now". Now each is tried
 * again, at most once a day, while it's within My work's window.
 *
 * Asking Zoom is cheap; Claude is only used when Zoom has a transcript.
 */
export function retryWithoutWriteUp(call: StoredCall, since: Date, now: Date = new Date()): boolean {
  if (!call.transcriptReadAt || call.summarisedAt) return false;
  if (call.startsAt < since) return false;
  if (call.transcriptNote && SETTLED_NOTE.test(call.transcriptNote)) return false;
  const t = now.getTime();
  if (t - call.transcriptReadAt.getTime() < DAILY_RETRY_MS) return false;
  if (call.transcriptFailedAt && t - call.transcriptFailedAt.getTime() < DAILY_RETRY_MS) return false;
  return true;
}

// ------------------------------------------------- readings that keep failing

/**
 * How many automatic tries a call gets when its reading keeps failing in a
 * way that might come right - a transcript Zoom is still processing, a
 * refused scope, Claude unreachable or answering something that won't parse.
 *
 * These used to be tried every six hours for as long as the call stayed
 * unread, which for a call that never comes right is for ever: a backlog of
 * the same failures, paid for on every pass. Now the gaps grow and the tries
 * run out - about three and a half days from the first, long enough for Zoom
 * to finish a transcript or for somebody to fix a key or a permission.
 */
export const MAX_READ_ATTEMPTS = 4;

/** The wait after the first, second and third failure. */
const RETRY_GAPS_MS = [6, 24, 48].map((h) => h * 60 * 60 * 1000);

/** How long to wait after `failures` failed readings in a row. */
export function retryGapMs(failures: number): number {
  return RETRY_GAPS_MS[Math.min(Math.max(failures, 1), RETRY_GAPS_MS.length) - 1];
}

export interface FailingCall {
  startsAt: Date;
  transcriptReadAt: Date | null;
  transcriptFailedAt: Date | null;
  transcriptAttempts: number;
}

/** Failed last time and it isn't time to try again yet. */
export function waitingToRetry(call: FailingCall, now: Date = new Date()): boolean {
  if (call.transcriptReadAt || !call.transcriptFailedAt) return false;
  return now.getTime() - call.transcriptFailedAt.getTime() < retryGapMs(call.transcriptAttempts);
}

/**
 * Whether to stop trying a call automatically, and the note that says so.
 *
 * Stops once the tries are used up, or once the call has fallen out of My
 * work's window with tries still left - nothing read from it now would be
 * offered as work anyway. The last failure's reason is kept in the note, so
 * the call says what went wrong rather than only that something did. "Read
 * this call now" still works on it.
 */
export function giveUpReading(
  call: { startsAt: Date; transcriptAttempts: number },
  lastReason: string | null,
  retrySince: Date,
): string | null {
  const why = lastReason ? ` The last try said: ${lastReason}` : "";
  if (call.transcriptAttempts >= MAX_READ_ATTEMPTS) {
    return `Stopped trying after ${call.transcriptAttempts} tries.${why} Use "Read this call now" to try again.`;
  }
  if (call.transcriptAttempts > 0 && call.startsAt < retrySince) {
    return `Stopped trying: this call is now older than My work reaches back.${why} Use "Read this call now" to try again.`;
  }
  return null;
}

// ------------------------------------------------------- too old to write up

/** The note on a call passed over as too old. Kept in step with the sync. */
export const PASSED_OVER_NOTE = /^Write-ups only cover calls/;

/**
 * Was this call already outside the write-up window when OneSpace first saw
 * it on Zoom?
 *
 * Judged as of first sight, not as of now. The window is there so a backfill
 * - the sync window pushed back a few months - doesn't pay to write up calls
 * nobody will read. It was judged against today, so a recent call the sync
 * didn't reach in time aged out of a rolling window while it waited, was
 * marked passed over, and was never looked at again. A call that was recent
 * when it was first seen is owed a write-up however long that takes.
 */
export function tooOldToWriteUp(startsAt: Date, seenAt: Date, window: Window): boolean {
  return startsAt < sinceOf(window, seenAt);
}

export interface LegacyCall {
  startsAt: Date;
  transcriptReadAt: Date | null;
  summarisedAt: Date | null;
  transcriptNote: string | null;
}

/**
 * When to take a meeting from before zoomSeenAt existed as first seen, and
 * whether it is one the sync wrongly passed over.
 *
 * - Not read yet: it was inside the window when the sync last walked it -
 *   otherwise it would have been passed over then - so it is owed, and is
 *   taken as seen when it happened.
 * - Passed over as too old, no write-up, and still within My work's window:
 *   most likely a recent call the sync ran out of time for. Put back in the
 *   queue, as seen when it happened, so it can't age out again.
 * - Read without a write-up for another reason: seen by the time it was
 *   read, so a daily retry isn't cut short by the window either.
 * - Anything else: seen now, which changes nothing about it.
 */
export function legacySeen(
  call: LegacyCall,
  retrySince: Date,
  now: Date = new Date(),
): { seenAt: Date; requeue: boolean } {
  if (call.summarisedAt) return { seenAt: now, requeue: false };
  if (!call.transcriptReadAt) return { seenAt: call.startsAt, requeue: false };
  if (
    call.transcriptNote &&
    PASSED_OVER_NOTE.test(call.transcriptNote) &&
    call.startsAt >= retrySince
  ) {
    return { seenAt: call.startsAt, requeue: true };
  }
  if (call.transcriptNote && PASSED_OVER_NOTE.test(call.transcriptNote)) {
    return { seenAt: now, requeue: false };
  }
  // Read, with no write-up for some other reason: it was seen by then.
  return { seenAt: call.transcriptReadAt, requeue: false };
}

// ------------------------------------------------- calls with no client on

/**
 * Zoom calls with no calendar event and no client on them, by UUID, until
 * when they needn't be asked about again.
 *
 * Nothing is stored for these - they aren't anybody's meeting - so every
 * pass of the sync used to ask Zoom for each one's participants again: one
 * API call apiece, every pass, sixty passes a night, all spent before a
 * single transcript was read. Held in memory, which is enough: the passes
 * of one night all land on the same process, and a restart costs one more
 * round of asking. Not forever, because a client domain added tomorrow can
 * turn yesterday's internal call into a client call.
 */
const PASSED_OVER_TTL_MS = 20 * 60 * 60 * 1000;
const noClientCalls = new Map<string, number>();

export function knownNoClient(uuid: string, now: number = Date.now()): boolean {
  const until = noClientCalls.get(uuid);
  if (until === undefined) return false;
  if (until <= now) {
    noClientCalls.delete(uuid);
    return false;
  }
  return true;
}

export function rememberNoClient(uuid: string, now: number = Date.now()): void {
  noClientCalls.set(uuid, now + PASSED_OVER_TTL_MS);
}

// ------------------------------------------------------------ health panel

export interface CallRow extends StoredCall {
  userId: string;
  zoomUuid: string | null;
}

export interface PersonHealth {
  id: string;
  name: string;
  /** Meetings on their calendar or Zoom in the window. */
  calls: number;
  /** Not linked to any Zoom call of theirs - hosted elsewhere, or not on Zoom. */
  notOnZoom: number;
  writtenUp: number;
  /** Linked to Zoom, not read yet. */
  waiting: number;
  /** Linked to Zoom, read, no write-up. */
  noWriteUp: number;
  /** The commonest reason given for those, if any. */
  topReason: string | null;
}

/** Per person: what happened to their recent calls. */
export function callHealth(rows: CallRow[], people: { id: string; name: string }[]): PersonHealth[] {
  return people.map((p) => {
    const mine = rows.filter((r) => r.userId === p.id);
    const onZoom = mine.filter((r) => r.zoomUuid);
    const noWriteUp = onZoom.filter((r) => r.transcriptReadAt && !r.summarisedAt);
    const reasons = new Map<string, number>();
    for (const r of noWriteUp) {
      const why = (r.transcriptNote ?? "No reason recorded").trim();
      reasons.set(why, (reasons.get(why) ?? 0) + 1);
    }
    const top = [...reasons.entries()].sort((a, b) => b[1] - a[1])[0];
    return {
      id: p.id,
      name: p.name,
      calls: mine.length,
      notOnZoom: mine.length - onZoom.length,
      writtenUp: onZoom.filter((r) => r.summarisedAt).length,
      waiting: onZoom.filter((r) => !r.transcriptReadAt).length,
      noWriteUp: noWriteUp.length,
      topReason: top ? top[0] : null,
    };
  });
}
