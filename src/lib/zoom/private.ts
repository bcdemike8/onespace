/**
 * Whether a Zoom call belongs to a meeting somebody marked private.
 *
 * Pure: no network, no database. The calendar sync writes down every private
 * event it passed over (SkippedMeeting, code "private"), with the Zoom id from
 * its invite. The Zoom sync reads calls on its own, so without this a private
 * client call would come straight back in as a "Zoom only" suggestion - and
 * have its transcript read - the moment the calendar stopped importing it.
 */

export interface PrivateEvent {
  googleId: string;
  zoomMeetingId: string | null;
  startsAt: Date;
}

export interface CalendarRow {
  googleId: string | null;
  zoomMeetingId: string | null;
  startsAt: Date;
}

/**
 * True when this call is the private meeting's, and must be left alone.
 *
 * @param row      The stored meeting the Zoom sync would otherwise attach the
 *                 call to, if it found one.
 * @param windowMs How far apart a calendar start and a Zoom start can be and
 *                 still be the same sitting - the sync's own ID window.
 */
export function isPrivateCall(
  call: { zoomMeetingId: string; startsAt: Date },
  privates: PrivateEvent[],
  row: CalendarRow | null,
  windowMs: number,
): boolean {
  // The call already sits on a meeting that has since been marked private -
  // one somebody had accepted before, which the calendar sync leaves in place.
  // Still not read.
  if (row?.googleId && privates.some((p) => p.googleId === row.googleId)) {
    return true;
  }

  // Only by Zoom id. A private entry with no Zoom link in it - a doctor's
  // appointment, a hold - says nothing about which call is which, and
  // matching it on the clock would swallow whatever client call happened to
  // start near it.
  const gaps = privates
    .filter((p) => p.zoomMeetingId === call.zoomMeetingId)
    .map((p) => Math.abs(p.startsAt.getTime() - call.startsAt.getTime()))
    .filter((gap) => gap <= windowMs);
  if (gaps.length === 0) return false;
  const nearestPrivate = Math.min(...gaps);

  if (!row) return true;

  // A personal meeting room keeps one Zoom id for every call held in it, so
  // a private meeting at 2 and a client call at 4 can share one. Whichever
  // calendar entry is nearer the call's start is the one it belongs to.
  if (
    row.zoomMeetingId === call.zoomMeetingId &&
    Math.abs(row.startsAt.getTime() - call.startsAt.getTime()) <= nearestPrivate
  ) {
    return false;
  }

  return true;
}
