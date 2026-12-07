import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_READ_ATTEMPTS,
  callHealth,
  giveUpReading,
  knownNoClient,
  legacySeen,
  rememberNoClient,
  retryWithoutWriteUp,
  tooOldToWriteUp,
  waitingToRetry,
  type CallRow,
} from "@/lib/zoom/retry";
import type { Window } from "@/lib/window";

/**
 * Recent calls without a write-up are retried once a day, and the admin
 * health panel counts what happened to each person's calls.
 */
const NOW = new Date("2026-11-25T12:00:00Z");
const SINCE = new Date("2026-11-16T06:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

const call = (over: Partial<CallRow> = {}): CallRow => ({
  userId: "yazmin",
  zoomUuid: "z1",
  startsAt: new Date("2026-11-20T16:00:00Z"),
  transcriptReadAt: hoursAgo(30),
  transcriptFailedAt: null,
  summarisedAt: null,
  transcriptNote: "This meeting was read before Claude was connected.",
  ...over,
});

test("a recent call read a day ago with no write-up is tried again", () => {
  assert.ok(retryWithoutWriteUp(call(), SINCE, NOW));
});

test("...but not more than once a day", () => {
  assert.ok(!retryWithoutWriteUp(call({ transcriptReadAt: hoursAgo(5) }), SINCE, NOW));
});

test("...and not within a day of a failed attempt", () => {
  assert.ok(!retryWithoutWriteUp(call({ transcriptFailedAt: hoursAgo(3) }), SINCE, NOW));
});

test("a call with a write-up is never retried", () => {
  assert.ok(!retryWithoutWriteUp(call({ summarisedAt: hoursAgo(30) }), SINCE, NOW));
});

test("a call not read yet is the ordinary sync's, not a retry", () => {
  assert.ok(!retryWithoutWriteUp(call({ transcriptReadAt: null }), SINCE, NOW));
});

test("calls older than My work's window aren't retried", () => {
  assert.ok(!retryWithoutWriteUp(call({ startsAt: new Date("2026-11-10T16:00:00Z") }), SINCE, NOW));
});

test("reasons that won't change by trying again aren't retried", () => {
  for (const note of [
    "The transcript for this call is only 80 characters - too little to write anything up from.",
    "Claude ran out of room writing this call up.",
    "Claude declined to write this call up.",
    "Write-ups only cover calls since 31 August 2026, so this one wasn't read.",
  ]) {
    assert.ok(!retryWithoutWriteUp(call({ transcriptNote: note }), SINCE, NOW), note);
  }
});

test("a call that wasn't recorded to the cloud is retried - Zoom may have it now", () => {
  assert.ok(
    retryWithoutWriteUp(
      call({ transcriptNote: "This call wasn't recorded to the cloud, so there's no transcript to read." }),
      SINCE,
      NOW,
    ),
  );
});

test("the health panel counts each person's calls by what happened to them", () => {
  const [h] = callHealth(
    [
      call({ summarisedAt: hoursAgo(20) }),
      call({ transcriptReadAt: null }),
      call(),
      call({ transcriptNote: "This meeting was read before Claude was connected." }),
      call({ zoomUuid: null, transcriptReadAt: null, transcriptNote: null }),
      call({ userId: "sam" }),
    ],
    [{ id: "yazmin", name: "Yazmin Dorsey" }],
  );
  assert.deepEqual(
    { calls: h.calls, writtenUp: h.writtenUp, waiting: h.waiting, noWriteUp: h.noWriteUp, notOnZoom: h.notOnZoom },
    { calls: 5, writtenUp: 1, waiting: 1, noWriteUp: 2, notOnZoom: 1 },
  );
  assert.equal(h.topReason, "This meeting was read before Claude was connected.");
});

// ------------------------------------------------------- too old to write up


const week: Window = { kind: "days", days: 7 };
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

test("a call seen the day after it happened is never too old, however long the read waits", () => {
  // Ten days old now, outside a seven-day window - but it was a day old
  // when the sync first saw it, so it is owed a write-up.
  assert.ok(!tooOldToWriteUp(daysAgo(10), daysAgo(9), week));
});

test("a call already outside the window when first seen is a backfill, and is passed over", () => {
  assert.ok(tooOldToWriteUp(daysAgo(40), NOW, week));
});

test("a fixed start date judges every call the same, whenever it was seen", () => {
  const since: Window = { kind: "date", from: new Date("2026-08-31T00:00:00Z") };
  assert.ok(tooOldToWriteUp(new Date("2026-08-20T16:00:00Z"), NOW, since));
  assert.ok(!tooOldToWriteUp(new Date("2026-09-02T16:00:00Z"), NOW, since));
});

const legacy = (over: Partial<Parameters<typeof legacySeen>[0]> = {}) => ({
  startsAt: daysAgo(9),
  transcriptReadAt: daysAgo(2),
  summarisedAt: null,
  transcriptNote:
    "Write-ups only cover calls in the last 7 days, so this one wasn't read. Use \"Read this call now\" if you want it after all.",
  ...over,
});

test("a recent call passed over as too old before this change goes back in the queue", () => {
  const seen = legacySeen(legacy(), SINCE, NOW);
  assert.ok(seen.requeue);
  // Taken as seen when it happened, so it can't age out again.
  assert.equal(seen.seenAt.getTime(), daysAgo(9).getTime());
  assert.ok(!tooOldToWriteUp(daysAgo(9), seen.seenAt, week));
});

test("...but not one older than My work's window", () => {
  const seen = legacySeen(legacy({ startsAt: daysAgo(30) }), SINCE, NOW);
  assert.ok(!seen.requeue);
  assert.equal(seen.seenAt.getTime(), NOW.getTime());
});

test("...and not one that has a write-up, or was passed over for another reason", () => {
  assert.ok(!legacySeen(legacy({ summarisedAt: daysAgo(1) }), SINCE, NOW).requeue);
  assert.ok(
    !legacySeen(legacy({ transcriptNote: "Claude declined to write this call up." }), SINCE, NOW)
      .requeue,
  );
});

test("a call read without a write-up for another reason was seen by the time it was read", () => {
  const seen = legacySeen(
    legacy({ transcriptNote: "This call wasn't recorded to the cloud." }),
    SINCE,
    NOW,
  );
  assert.ok(!seen.requeue);
  assert.equal(seen.seenAt.getTime(), daysAgo(2).getTime());
});

test("a call not read yet was inside the window last time, so it is owed", () => {
  const seen = legacySeen(legacy({ transcriptReadAt: null, transcriptNote: null }), SINCE, NOW);
  assert.ok(!seen.requeue);
  assert.equal(seen.seenAt.getTime(), daysAgo(9).getTime());
});

test("a call with no client on it isn't asked about again for most of a day", () => {
  const t = NOW.getTime();
  assert.ok(!knownNoClient("internal-1", t));
  rememberNoClient("internal-1", t);
  assert.ok(knownNoClient("internal-1", t + 60_000));
  assert.ok(knownNoClient("internal-1", t + 19 * 3_600_000));
  // A client domain added since can make it a client call; ask again.
  assert.ok(!knownNoClient("internal-1", t + 21 * 3_600_000));
});

// ------------------------------------------------- readings that keep failing

const failing = (over: Partial<Parameters<typeof waitingToRetry>[0]> = {}) => ({
  startsAt: hoursAgo(48),
  transcriptReadAt: null,
  transcriptFailedAt: hoursAgo(1),
  transcriptAttempts: 1,
  ...over,
});

test("the wait after a failure grows: six hours, then a day, then two", () => {
  assert.ok(waitingToRetry(failing({ transcriptFailedAt: hoursAgo(5) }), NOW));
  assert.ok(!waitingToRetry(failing({ transcriptFailedAt: hoursAgo(7) }), NOW));

  assert.ok(waitingToRetry(failing({ transcriptAttempts: 2, transcriptFailedAt: hoursAgo(20) }), NOW));
  assert.ok(!waitingToRetry(failing({ transcriptAttempts: 2, transcriptFailedAt: hoursAgo(25) }), NOW));

  assert.ok(waitingToRetry(failing({ transcriptAttempts: 3, transcriptFailedAt: hoursAgo(40) }), NOW));
  assert.ok(!waitingToRetry(failing({ transcriptAttempts: 3, transcriptFailedAt: hoursAgo(49) }), NOW));
});

test("a call that hasn't failed, or is settled, isn't waiting on anything", () => {
  assert.ok(!waitingToRetry(failing({ transcriptFailedAt: null, transcriptAttempts: 0 }), NOW));
  assert.ok(!waitingToRetry(failing({ transcriptReadAt: hoursAgo(1) }), NOW));
});

test("a failing reading is tried at most four times, then stopped with the reason kept", () => {
  for (let tries = 1; tries < MAX_READ_ATTEMPTS; tries++) {
    assert.equal(
      giveUpReading({ startsAt: hoursAgo(48), transcriptAttempts: tries }, "Zoom refused.", SINCE),
      null,
    );
  }
  const note = giveUpReading(
    { startsAt: hoursAgo(48), transcriptAttempts: MAX_READ_ATTEMPTS },
    "Zoom refused the download.",
    SINCE,
  );
  assert.ok(note?.startsWith("Stopped trying after 4 tries."));
  assert.ok(note?.includes("Zoom refused the download."));
  assert.ok(note?.includes("Read this call now"));
});

test("...or sooner, once it has left My work's window", () => {
  const note = giveUpReading(
    { startsAt: new Date("2026-11-10T16:00:00Z"), transcriptAttempts: 1 },
    "Claude couldn't read the transcript.",
    SINCE,
  );
  assert.ok(note?.startsWith("Stopped trying: this call is now older than My work reaches back."));
});

test("a call that hasn't failed yet is never given up on for its age alone", () => {
  assert.equal(
    giveUpReading({ startsAt: new Date("2026-11-10T16:00:00Z"), transcriptAttempts: 0 }, null, SINCE),
    null,
  );
});

test("once given up on, the daily retry leaves it alone too", () => {
  const note = giveUpReading(
    { startsAt: hoursAgo(48), transcriptAttempts: MAX_READ_ATTEMPTS },
    null,
    SINCE,
  )!;
  assert.ok(!retryWithoutWriteUp(call({ transcriptNote: note }), SINCE, NOW));
});
