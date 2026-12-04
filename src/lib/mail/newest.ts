/** A thread as a search lists it: no date, but a history id that only grows. */
export interface ListedThread {
  id: string;
  historyId: string;
}

/**
 * The newest `limit` threads out of several searches.
 *
 * Each search comes back newest first, but only within itself, so the lists
 * can't simply be joined and cut. A thread's history id rises every time the
 * thread changes - a new message most of all - so it orders threads from
 * different searches by how recently they moved.
 *
 * Joining and cutting is what the sync used to do. Once the first twenty
 * clients had 150 threads between them, the rest were never searched at all,
 * and their new mail never reached the inbox.
 */
export function newestThreads(lists: ListedThread[][], limit: number): string[] {
  const byId = new Map<string, bigint>();
  for (const list of lists) {
    for (const t of list) {
      let rank: bigint;
      try {
        rank = BigInt(t.historyId);
      } catch {
        rank = BigInt(0);
      }
      const seen = byId.get(t.id);
      if (seen === undefined || rank > seen) byId.set(t.id, rank);
    }
  }
  return [...byId.entries()]
    .sort((a, b) => (a[1] === b[1] ? 0 : a[1] > b[1] ? -1 : 1))
    .slice(0, limit)
    .map(([id]) => id);
}
