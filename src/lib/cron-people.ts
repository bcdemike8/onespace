import "server-only";
import { db } from "@/lib/db";

/**
 * Whose turn it is, for a job that runs one person per request.
 *
 * The calendar, mail and Zoom syncs used to do everybody inside a single
 * HTTP call. Reading seven diaries over three weeks, with a database round
 * trip per meeting, takes minutes — and Railway's gateway gives up long
 * before that and returns a 502 with no body. The cron log said
 * "calendar failed (502)" every night, which meant the nightly sync had
 * never once completed.
 *
 * So each request now handles one person and says who is next. Every call is
 * seconds, nothing is near any timeout, and a run that dies halfway resumes
 * from where it stopped instead of starting the whole thing again.
 */
export interface Turn {
  person: { id: string; name: string } | null;
  /** Is there anybody after this one? The caller passes person.id as `after`. */
  more: boolean;
  /** People passed over because their own request failed, named for the log. */
  skipped: { id: string; name: string }[];
}

/**
 * The most people one request will step over. The caller gives up after a
 * few failures in a row anyway; this only stops a bad URL asking for a
 * thousand.
 */
const MAX_SKIP = 20;

/**
 * `after` and `skip` from a cron request's query string.
 *
 * `skip` is how the caller moves past somebody whose request failed. A
 * timeout or a 502 comes back with no body, so the caller never learns who
 * it was - but it does know who came before them, and that the next person
 * along broke. "After X, skip one" names them without needing their id.
 */
export function turnFrom(request: Request): { after: string | null; skip: number } {
  const params = new URL(request.url).searchParams;
  const raw = Number.parseInt(params.get("skip") ?? "", 10);
  const skip = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), MAX_SKIP) : 0;
  return { after: params.get("after") || null, skip };
}

export async function nextTurn(after: string | null, skip = 0): Promise<Turn> {
  // Ordered by id rather than by name: a name can change mid-run, and an
  // order that changes under a cursor either skips somebody or loops.
  const rows = await db.user.findMany({
    where: { isActive: true, ...(after ? { id: { gt: after } } : {}) },
    orderBy: { id: "asc" },
    take: skip + 2,
    select: { id: true, name: true },
  });

  const rest = rows.slice(skip);
  return {
    person: rest[0] ?? null,
    more: rest.length > 1,
    skipped: rows.slice(0, skip),
  };
}
