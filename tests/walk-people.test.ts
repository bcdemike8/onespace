import { test } from "node:test";
import assert from "node:assert/strict";
import { walkPeople } from "../scripts/walk-people.mjs";

/**
 * One mailbox used to stop the nightly mail sync for everybody after it.
 *
 * These stand in for the app: a list of people, ordered by id, answering the
 * same `after` / `skip` query the real endpoints read, with chosen people
 * failing the way a timeout does - no body at all.
 */

type Person = { id: string; name: string };
type Answer = { ok: true; body: unknown } | { ok: false; fatal?: boolean };
const team: Person[] = ["a", "b", "c", "d", "e"].map((id) => ({ id, name: id.toUpperCase() }));

function fakeApp(people: Person[], failing: Set<string>, refuse = false) {
  const synced: string[] = [];
  const asked: string[] = [];

  async function call(url: string): Promise<Answer> {
    asked.push(url);
    if (refuse) return { ok: false, fatal: true };

    const q = new URL(url, "https://onespace.test").searchParams;
    const after = q.get("after");
    const skip = Number(q.get("skip") ?? 0);
    const rest = people.filter((p) => !after || p.id > after);
    const skipped = rest.slice(0, skip);
    const person = rest[skip] ?? null;

    if (!person) return { ok: true, body: { done: true, skipped } };
    if (failing.has(person.id)) return { ok: false };

    synced.push(person.id);
    return { ok: true, body: { person, more: rest.length > skip + 1, skipped } };
  }

  return { call, synced, asked };
}

test("everyone is synced when nobody fails", async () => {
  const app = fakeApp(team, new Set());
  const r = await walkPeople(app.call, "/api/cron/mail-sync");
  assert.deepEqual(app.synced, ["a", "b", "c", "d", "e"]);
  assert.deepEqual(r, { ok: true, skipped: [] });
});

test("one failing mailbox no longer costs everybody after it", async () => {
  const app = fakeApp(team, new Set(["b"]));
  const r = await walkPeople(app.call, "/api/cron/mail-sync");
  assert.deepEqual(app.synced, ["a", "c", "d", "e"]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.skipped, ["B"], "the person who failed is named, though their request had no body");
});

test("the first person failing is stepped over too", async () => {
  const app = fakeApp(team, new Set(["a"]));
  const r = await walkPeople(app.call, "/api/cron/mail-sync");
  assert.deepEqual(app.synced, ["b", "c", "d", "e"]);
  assert.deepEqual(r.skipped, ["A"]);
  assert.equal(app.asked[1], "/api/cron/mail-sync?skip=1");
});

test("the last person failing still ends the walk cleanly", async () => {
  const app = fakeApp(team, new Set(["e"]));
  const r = await walkPeople(app.call, "/api/cron/mail-sync");
  assert.deepEqual(app.synced, ["a", "b", "c", "d"]);
  assert.deepEqual(r, { ok: true, skipped: ["E"] });
});

test("two failures together are both stepped over", async () => {
  const app = fakeApp(team, new Set(["b", "c"]));
  const r = await walkPeople(app.call, "/api/cron/mail-sync");
  assert.deepEqual(app.synced, ["a", "d", "e"]);
  assert.deepEqual(r.skipped, ["B", "C"]);
});

test("several failures in a row mean the app is down, and the walk stops", async () => {
  const app = fakeApp(team, new Set(["a", "b", "c", "d", "e"]));
  const r = await walkPeople(app.call, "/api/cron/mail-sync");
  assert.equal(r.ok, false);
  assert.equal(app.asked.length, 3);
  assert.match(r.gaveUp ?? "", /3 people in a row/);
});

test("a refused job stops at once rather than trying everybody", async () => {
  const app = fakeApp(team, new Set(), true);
  const r = await walkPeople(app.call, "/api/cron/mail-sync");
  assert.equal(r.ok, false);
  assert.equal(app.asked.length, 1);
});
