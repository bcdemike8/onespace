import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SINCE,
  ageBucket,
  asSince,
  buildUninvoiced,
  sinceParam,
  sincePresets,
  daysSinceClose,
  toCsv,
  type UninvoicedDeal,
} from "@/lib/crm/uninvoiced";

const TODAY = new Date(Date.UTC(2026, 10, 30, 15, 0));
const daysAgo = (n: number) => new Date(TODAY.getTime() - n * 86_400_000);

const deal = (over: Partial<UninvoicedDeal> = {}): UninvoicedDeal => ({
  id: Math.random().toString(36).slice(2),
  name: "A deal",
  clientId: "c1",
  clientName: "Acme",
  partnerName: "Outreach",
  ownerName: "Brianna",
  amount: 1000,
  closeDate: daysAgo(10),
  paymentTerms: null,
  partnerHold: false,
  billingContactName: null,
  billingContactEmail: null,
  invoicePaidAt: null,
  projectCompletionDate: null,
  ...over,
});

const names = (rows: { name: string }[]) => rows.map((r) => r.name);

test("days since close counts calendar days, ignoring the time of day", () => {
  assert.equal(daysSinceClose(new Date(Date.UTC(2026, 10, 30)), TODAY), 0);
  assert.equal(daysSinceClose(new Date(Date.UTC(2026, 10, 29, 23, 59)), TODAY), 1);
  assert.equal(daysSinceClose(new Date(Date.UTC(2026, 9, 8)), TODAY), 53);
  // A close date in the future is not negative days overdue.
  assert.equal(daysSinceClose(new Date(Date.UTC(2026, 11, 5)), TODAY), 0);
});

test("age buckets have inclusive upper edges", () => {
  assert.equal(ageBucket(0), "0-30");
  assert.equal(ageBucket(30), "0-30");
  assert.equal(ageBucket(31), "31-60");
  assert.equal(ageBucket(60), "31-60");
  assert.equal(ageBucket(90), "61-90");
  assert.equal(ageBucket(91), "90+");
});

test("the cutoff falls back to the default on anything that isn't a date", () => {
  assert.equal(asSince(undefined)!.toISOString().slice(0, 10), DEFAULT_SINCE);
  assert.equal(asSince("last year")!.toISOString().slice(0, 10), DEFAULT_SINCE);
  assert.equal(asSince("2025-07-01")!.toISOString().slice(0, 10), "2025-07-01");
});

test("all time is the 'all' preset, or a date field cleared and applied", () => {
  assert.equal(asSince("all"), null);
  assert.equal(asSince(""), null);
  assert.equal(sinceParam(null), "all");
});

test("the default is July 1, 2026", () => {
  assert.equal(DEFAULT_SINCE, "2026-07-01");
  assert.equal(sinceParam(asSince(undefined)), "2026-07-01");
});

test("presets count back from today, and the active one round-trips", () => {
  const presets = sincePresets(TODAY);
  assert.deepEqual(
    presets.map((p) => [p.label, p.since]),
    [
      ["Since Jul 1, 2026", "2026-07-01"],
      ["This year", "2026-01-01"],
      ["Last 6 months", "2026-05-30"],
      ["Last 12 months", "2025-11-30"],
      ["Last 2 years", "2024-11-30"],
      ["All time", "all"],
    ],
  );
  for (const p of presets) assert.equal(sinceParam(asSince(p.since)), p.since);
});

test("oldest first, then biggest, then by name", () => {
  const r = buildUninvoiced(
    [
      deal({ name: "New", closeDate: daysAgo(3) }),
      deal({ name: "Old small", closeDate: daysAgo(100), amount: 500 }),
      deal({ name: "Old big", closeDate: daysAgo(100), amount: 9000 }),
    ],
    {},
    TODAY,
  );
  assert.deepEqual(names(r.rows), ["Old big", "Old small", "New"]);
  assert.equal(r.total, 10_500);
});

test("paid but never marked sent is listed apart and not counted as owed", () => {
  const r = buildUninvoiced(
    [deal({ name: "Owed" }), deal({ name: "Paid", invoicePaidAt: daysAgo(1), amount: 4900 })],
    {},
    TODAY,
  );
  assert.deepEqual(names(r.rows), ["Owed"]);
  assert.deepEqual(names(r.paidNotMarkedSent), ["Paid"]);
  assert.equal(r.total, 1000);
});

test("partner hold is included by default and can be left out or isolated", () => {
  const ds = [deal({ name: "Held", partnerHold: true }), deal({ name: "Free" })];
  assert.deepEqual(names(buildUninvoiced(ds, {}, TODAY).rows).sort(), ["Free", "Held"]);
  assert.deepEqual(names(buildUninvoiced(ds, { hold: "exclude" }, TODAY).rows), ["Free"]);
  assert.deepEqual(names(buildUninvoiced(ds, { hold: "only" }, TODAY).rows), ["Held"]);
});

test("the age filter narrows the rows but leaves every bucket's figures", () => {
  const ds = [
    deal({ name: "Recent", closeDate: daysAgo(5), amount: 100 }),
    deal({ name: "Stale", closeDate: daysAgo(120), amount: 200 }),
  ];
  const r = buildUninvoiced(ds, { age: "90+" }, TODAY);
  assert.deepEqual(names(r.rows), ["Stale"]);
  assert.equal(r.total, 200);
  assert.deepEqual(r.buckets["0-30"], { count: 1, total: 100 });
  assert.deepEqual(r.buckets["90+"], { count: 1, total: 200 });
});

test("type filter treats no partner as Direct", () => {
  const ds = [deal({ name: "Direct one", partnerName: null }), deal({ name: "Partnered" })];
  assert.deepEqual(names(buildUninvoiced(ds, { type: "Direct" }, TODAY).rows), ["Direct one"]);
});

test("CSV quotes commas and carries the age", () => {
  const r = buildUninvoiced(
    [deal({ name: "YugaByte, SC", closeDate: new Date(Date.UTC(2026, 9, 8)), amount: 4900 })],
    {},
    TODAY,
  );
  const [header, row] = toCsv(r.rows).split("\r\n");
  assert.match(header, /^Deal,Account,Type,Owner,Close date,Days since close,Amount/);
  assert.match(row, /^"YugaByte, SC",Acme,Outreach,Brianna,2026-10-08,53,4900,/);
});
