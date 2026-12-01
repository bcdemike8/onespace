import { test } from "node:test";
import assert from "node:assert/strict";
import { meetingClientWhere } from "@/lib/meeting-client-filter";

test("a filed call goes by its project's client only", () => {
  const where = meetingClientWhere("c1", ["p1"], ["acme.com"]);
  const or = where.OR!;
  assert.deepEqual(or[0], { project: { clientId: "c1" } });
  assert.deepEqual(or[1], { timeEntry: { project: { clientId: "c1" } } });
  // The suggestion and domain rules only apply to calls not filed anywhere.
  assert.equal((or[2] as { projectId: null }).projectId, null);
  assert.equal((or[2] as { timeEntryId: null }).timeEntryId, null);
});

test("an unfiled call matches on the suggestion, the project or a domain", () => {
  const where = meetingClientWhere("c1", ["p1", "p2"], ["acme.com"]);
  const unfiled = (where.OR![2] as { OR: unknown[] }).OR;
  assert.deepEqual(unfiled, [
    { suggestedClientId: "c1" },
    { suggestedProjectId: { in: ["p1", "p2"] } },
    { externalDomains: { hasSome: ["acme.com"] } },
  ]);
});

test("a client with no projects or domains still matches its suggestions", () => {
  const where = meetingClientWhere("c1", [], []);
  const unfiled = (where.OR![2] as { OR: unknown[] }).OR;
  assert.deepEqual(unfiled, [{ suggestedClientId: "c1" }]);
});
