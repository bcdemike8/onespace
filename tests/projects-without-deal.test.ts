import { test } from "node:test";
import assert from "node:assert/strict";
import {
  asBillingFilter,
  asDirection,
  asSortKey,
  asStatusFilter,
  billingIn,
  byOwner,
  ownerChoices,
  sortProjects,
  statusIn,
  summarize,
  toCsv,
  type NoDealProject,
} from "@/lib/projects-without-deal";

const TODAY = new Date(Date.UTC(2026, 11, 6, 15));
const daysAgo = (n: number) => new Date(TODAY.getTime() - n * 86_400_000);

const project = (over: Partial<NoDealProject> = {}): NoDealProject => ({
  id: Math.random().toString(36).slice(2),
  name: "A project",
  code: null,
  clientId: "c1",
  clientName: "Acme",
  partnerName: null,
  ownerId: "u1",
  ownerName: "Brianna",
  status: "ACTIVE",
  billingType: "HOURLY",
  startDate: null,
  dueDate: null,
  createdAt: daysAgo(60),
  budgetHours: null,
  budgetCents: null,
  loggedMinutes: 0,
  lastLoggedOn: null,
  ...over,
});

const names = (rows: NoDealProject[]) => rows.map((r) => r.name);

test("by default: Active and On hold, Hourly and Fixed fee", () => {
  assert.deepEqual(statusIn(asStatusFilter(undefined)), ["ACTIVE", "ON_HOLD"]);
  assert.deepEqual(billingIn(asBillingFilter(undefined)), ["HOURLY", "FIXED_FEE"]);
});

test("the filters widen, narrow, and ignore anything unknown", () => {
  assert.equal(statusIn(asStatusFilter("all")), null);
  assert.deepEqual(statusIn(asStatusFilter("COMPLETED")), ["COMPLETED"]);
  assert.deepEqual(statusIn(asStatusFilter("nonsense")), ["ACTIVE", "ON_HOLD"]);
  assert.equal(billingIn(asBillingFilter("all")), null);
  assert.deepEqual(billingIn(asBillingFilter("NON_BILLABLE")), ["NON_BILLABLE"]);
  assert.deepEqual(billingIn(asBillingFilter("")), ["HOURLY", "FIXED_FEE"]);
});

test("most hours logged first by default, ties to the oldest project", () => {
  const key = asSortKey(undefined);
  assert.equal(key, "logged");
  const rows = sortProjects(
    [
      project({ name: "Little", loggedMinutes: 60 }),
      project({ name: "Newer tie", loggedMinutes: 600, createdAt: daysAgo(5) }),
      project({ name: "Older tie", loggedMinutes: 600, createdAt: daysAgo(90) }),
      project({ name: "None", loggedMinutes: 0 }),
    ],
    key,
    asDirection(undefined, key),
  );
  assert.deepEqual(names(rows), ["Older tie", "Newer tie", "Little", "None"]);
});

test("blanks sort last whichever way", () => {
  const ds = [
    project({ name: "No account", clientName: null, clientId: null }),
    project({ name: "Zed", clientName: "Zed Co" }),
    project({ name: "Ay", clientName: "Ay Co" }),
  ];
  assert.deepEqual(names(sortProjects(ds, "account", "asc")), ["Ay", "Zed", "No account"]);
  assert.deepEqual(names(sortProjects(ds, "account", "desc")), ["Zed", "Ay", "No account"]);
});

test("the summary counts hours, recent work and missing accounts", () => {
  const s = summarize(
    [
      project({ loggedMinutes: 90, lastLoggedOn: daysAgo(3) }),
      project({ loggedMinutes: 30, lastLoggedOn: daysAgo(45) }),
      project({ clientId: null, clientName: null }),
    ],
    TODAY,
  );
  assert.deepEqual(s, { count: 3, loggedMinutes: 120, recentlyWorked: 1, noAccount: 1 });
});

test("owner filter, with Nobody for unowned projects", () => {
  const ds = [
    project({ name: "Mine", ownerId: "u1", ownerName: "Brianna" }),
    project({ name: "Theirs", ownerId: "u2", ownerName: "Ian" }),
    project({ name: "Orphan", ownerId: null, ownerName: null }),
  ];
  assert.deepEqual(ownerChoices(ds), [
    { value: "u1", label: "Brianna" },
    { value: "u2", label: "Ian" },
    { value: "none", label: "Nobody" },
  ]);
  assert.deepEqual(names(byOwner(ds, "u2")), ["Theirs"]);
  assert.deepEqual(names(byOwner(ds, "none")), ["Orphan"]);
  assert.equal(byOwner(ds, undefined).length, 3);
});

test("CSV quotes commas and gives hours as decimals", () => {
  const [header, row] = toCsv([
    project({
      name: "Acme, phase 2",
      budgetCents: 1_250_000,
      loggedMinutes: 90,
      lastLoggedOn: new Date(Date.UTC(2026, 11, 1)),
      createdAt: new Date(Date.UTC(2026, 9, 1)),
    }),
  ]).split("\r\n");
  assert.match(header, /^Project,Code,Account,Partner,Owner,Status,Billing,/);
  assert.equal(
    row,
    '"Acme, phase 2",,Acme,,Brianna,Active,Hourly,,,,12500,1.5,2026-12-01,2026-10-01',
  );
});
