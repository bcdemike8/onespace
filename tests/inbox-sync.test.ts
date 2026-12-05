import { test } from "node:test";
import assert from "node:assert/strict";
import { newestThreads } from "@/lib/mail/newest";
import { asDateChoice, dateWhere, dayStartsAt, inboxHref } from "@/lib/inbox-filters";

test("newest threads are chosen across every search, not the first one's", () => {
  // The first twenty clients alone fill the cap; the newest thread is in the
  // second search. Joining and cutting the lists would have lost it.
  const first = Array.from({ length: 150 }, (_, i) => ({
    id: `a${i}`,
    historyId: String(1000 - i),
  }));
  const second = [{ id: "b0", historyId: "5000" }];
  const ids = newestThreads([first, second], 150);
  assert.equal(ids.length, 150);
  assert.equal(ids[0], "b0");
  assert.ok(!ids.includes("a149"), "the oldest of the first search makes room");
});

test("a thread found by two searches is counted once", () => {
  const ids = newestThreads(
    [
      [{ id: "t", historyId: "10" }],
      [{ id: "t", historyId: "12" }, { id: "u", historyId: "11" }],
    ],
    10,
  );
  assert.deepEqual(ids, ["t", "u"]);
});

test("history ids are compared as numbers, not text", () => {
  const ids = newestThreads([[{ id: "small", historyId: "999" }, { id: "big", historyId: "1000" }]], 2);
  assert.deepEqual(ids, ["big", "small"]);
});

test("date choice: presets, custom ranges and bad input", () => {
  assert.deepEqual(asDateChoice({}), { when: "any", from: null, to: null });
  assert.deepEqual(asDateChoice({ when: "7d", from: "2026-01-01" }), {
    when: "7d",
    from: null,
    to: null,
  });
  assert.deepEqual(asDateChoice({ when: "custom", from: "2026-12-04", to: "2026-12-01" }), {
    when: "custom",
    from: "2026-12-01",
    to: "2026-12-04",
  });
  assert.deepEqual(asDateChoice({ from: "not-a-date", to: "" }), {
    when: "any",
    from: null,
    to: null,
  });
});

test("a day starts at local midnight in the org's zone, across a clock change", () => {
  // Central: UTC-6 in December, UTC-5 in July.
  assert.equal(dayStartsAt("2026-12-04", "America/Chicago").toISOString(), "2026-12-04T06:00:00.000Z");
  assert.equal(dayStartsAt("2026-07-01", "America/Chicago").toISOString(), "2026-07-01T05:00:00.000Z");
  // The day the clocks go back: midnight is still daylight time.
  assert.equal(dayStartsAt("2026-11-01", "America/Chicago").toISOString(), "2026-11-01T05:00:00.000Z");
});

test("date filters become a range on the last message", () => {
  const tz = "America/Chicago";
  assert.deepEqual(dateWhere(asDateChoice({}), "2026-12-04", tz), {});
  assert.equal(
    dateWhere(asDateChoice({ when: "today" }), "2026-12-04", tz).lastMessageAt?.gte?.toISOString(),
    "2026-12-04T06:00:00.000Z",
  );
  assert.equal(
    dateWhere(asDateChoice({ when: "7d" }), "2026-12-04", tz).lastMessageAt?.gte?.toISOString(),
    "2026-11-28T06:00:00.000Z",
  );
  const range = dateWhere(asDateChoice({ from: "2026-12-01", to: "2026-12-02" }), "2026-12-04", tz);
  assert.equal(range.lastMessageAt?.gte?.toISOString(), "2026-12-01T06:00:00.000Z");
  // Both days included: up to the start of the 3rd.
  assert.equal(range.lastMessageAt?.lt?.toISOString(), "2026-12-03T06:00:00.000Z");
});

test("inbox links keep the dates and leave the defaults out", () => {
  assert.equal(inboxHref({ when: "7d", reply: "waiting" }), "/inbox?reply=waiting&when=7d");
  assert.equal(inboxHref({ from: "2026-12-01", to: "2026-12-02" }, { reply: "all" }), "/inbox?from=2026-12-01&to=2026-12-02");
  assert.equal(inboxHref({ when: "7d" }, { when: null }), "/inbox");
});
