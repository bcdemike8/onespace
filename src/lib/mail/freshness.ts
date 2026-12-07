/**
 * Whether somebody's mailbox should be read again because they've just
 * opened a page that shows it.
 *
 * The inbox used to be only as fresh as the scheduled job, which ran once a
 * weekday morning, plus whenever somebody remembered to press "Sync my mail".
 * Most people never did, so most inboxes were a day behind and looked broken.
 *
 * Opening the Inbox or My work now reads that person's mailbox in the
 * background when it's gone stale. The scheduled job still runs; this is
 * what keeps an inbox current when the job is slow, hourly, or broken.
 *
 * Kept free of the database so the rule can be tested on its own.
 */

/** Read more recently than this and the page shows what it has. */
export const MAIL_STALE_MS = 10 * 60_000;

/**
 * The least time between two background reads of one mailbox, whether the
 * last one worked or not.
 *
 * A mailbox that keeps failing never moves its "last read", so without this
 * every page load would ask Gmail again. It also stops two tabs opened
 * together, or a quick Inbox → My work → Inbox, from reading it twice over.
 */
export const MAIL_RETRY_MS = 10 * 60_000;

export function mailNeedsReading(
  lastRead: Date | null,
  now: Date,
  staleMs: number = MAIL_STALE_MS,
): boolean {
  if (!lastRead) return true;
  return now.getTime() - lastRead.getTime() >= staleMs;
}

/**
 * The cut-off for claiming a background read: a claim older than this has
 * expired and can be taken again.
 *
 * Claims are stored as ISO strings, which compare correctly as text because
 * toISOString always gives the same fixed-width shape. That is what lets the
 * claim be a single conditional update rather than a read and then a write
 * that two requests could both get through.
 */
export function claimCutoff(now: Date, retryMs: number = MAIL_RETRY_MS): string {
  return new Date(now.getTime() - retryMs).toISOString();
}
