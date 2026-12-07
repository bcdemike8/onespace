import { test } from "node:test";
import assert from "node:assert/strict";
import { claimCutoff, mailNeedsReading, MAIL_RETRY_MS, MAIL_STALE_MS } from "@/lib/mail/freshness";

const now = new Date("2026-12-07T15:00:00.000Z");
const ago = (ms: number) => new Date(now.getTime() - ms);

test("a mailbox never read is always worth reading", () => {
  assert.equal(mailNeedsReading(null, now), true);
});

test("a mailbox read a moment ago is left alone", () => {
  assert.equal(mailNeedsReading(ago(60_000), now), false);
  assert.equal(mailNeedsReading(ago(MAIL_STALE_MS - 1), now), false);
});

test("a mailbox read longer ago than the window is read again", () => {
  assert.equal(mailNeedsReading(ago(MAIL_STALE_MS), now), true);
  // The case that started this: read by last night's job, opened at 9am.
  assert.equal(mailNeedsReading(ago(14 * 60 * 60_000), now), true);
});

test("the claim cut-off sits the retry window before now, as fixed-width ISO text", () => {
  const cutoff = claimCutoff(now);
  assert.equal(cutoff, ago(MAIL_RETRY_MS).toISOString());
  assert.match(cutoff, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
});

test("claims compare correctly as text, which the one-step claim relies on", () => {
  const cutoff = claimCutoff(now);
  const expired = ago(MAIL_RETRY_MS + 1).toISOString();
  const recent = ago(MAIL_RETRY_MS - 1).toISOString();
  // A claim older than the cut-off can be taken; a newer one can't.
  assert.ok(expired < cutoff);
  assert.ok(!(recent < cutoff));
  // Across an hour, day and month boundary, where digit counts don't change.
  assert.ok(new Date("2026-11-30T23:59:59.999Z").toISOString() < new Date("2026-12-01T00:00:00.000Z").toISOString());
});
