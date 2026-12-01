// Walking everybody, one request per person, without one person stopping
// the rest.
//
// The calendar and mail endpoints each do one person and say who is next.
// The walk used to give up at the first failed request, so a single mailbox
// that timed out cost everybody after it - every night, silently, because
// the people before it synced fine and the inbox looked half-alive.
//
// Now a failed request moves on to the next person. The caller can't always
// say who failed (a timeout or a 502 has no body), so it asks the endpoint
// for "the person after the last one who worked, skipping N" and the
// endpoint names who it stepped over on the next answer.
//
// Kept separate from cron.mjs, which runs on import and exits, so the walk
// can be tested on its own.

/** Failures in a row before the walk decides the app itself is the problem. */
export const MAX_FAILURES_IN_A_ROW = 3;

/**
 * @param {(path: string) => Promise<{ ok: true, body: any } | { ok: false, fatal?: boolean }>} call
 *   One request. `fatal` means no person could succeed either - a wrong
 *   secret, Google not connected - so there is no point moving on.
 * @param {string} path The endpoint, e.g. /api/cron/mail-sync.
 * @returns {Promise<{ ok: boolean, skipped: string[], gaveUp?: string }>}
 *   `ok` is true when the walk reached the end, even if people were skipped
 *   on the way. `skipped` names them where the endpoint could.
 */
export async function walkPeople(call, path, { maxFailuresInARow = MAX_FAILURES_IN_A_ROW } = {}) {
  let after = null;
  let skip = 0;
  let failuresInARow = 0;
  const skipped = [];

  for (let turn = 1; turn <= 200; turn++) {
    const query = [
      after ? `after=${encodeURIComponent(after)}` : null,
      skip > 0 ? `skip=${skip}` : null,
    ].filter(Boolean);
    const sep = path.includes("?") ? "&" : "?";
    const result = await call(query.length ? `${path}${sep}${query.join("&")}` : path);

    if (!result.ok) {
      if (result.fatal) return { ok: false, skipped, gaveUp: "the app refused the job outright" };
      failuresInARow += 1;
      if (failuresInARow >= maxFailuresInARow) {
        return {
          ok: false,
          skipped,
          gaveUp: `${failuresInARow} people in a row failed, so the app itself is probably the problem`,
        };
      }
      // Step over whoever that was and carry on with the next person.
      skip += 1;
      continue;
    }

    failuresInARow = 0;
    const body = result.body ?? {};
    for (const p of body.skipped ?? []) skipped.push(p.name ?? p.id);

    if (!body.person || !body.more) return { ok: true, skipped };
    after = body.person.id;
    skip = 0;
  }

  return { ok: true, skipped };
}
