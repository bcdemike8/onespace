import { test } from "node:test";
import assert from "node:assert/strict";
import { planFiling, type FilingRow } from "@/lib/meeting-filing";

const row = (over: Partial<FilingRow>): FilingRow => ({
  id: "m",
  status: "ACCEPTED",
  noClient: false,
  projectId: null,
  suggestedProjectId: null,
  entryProjectId: null,
  ...over,
});

test("a call logged by hand goes to its suggested project", () => {
  const plan = planFiling([row({ id: "a", suggestedProjectId: "p1" })]);
  assert.deepEqual(plan.file, [{ id: "a", projectId: "p1", reason: "suggested" }]);
});

test("a call with a time entry follows the entry, and is left alone if it already does", () => {
  const plan = planFiling([
    row({ id: "a", projectId: "p1", entryProjectId: "p1", suggestedProjectId: "p9" }),
    row({ id: "b", projectId: "p1", entryProjectId: "p2" }),
  ]);
  assert.deepEqual(plan.file, [{ id: "b", projectId: "p2", reason: "time entry" }]);
});

test("an already filed call keeps its project", () => {
  const plan = planFiling([row({ projectId: "p1", suggestedProjectId: "p2" })]);
  assert.deepEqual(plan.file, []);
});

test("nothing to go on, or an internal call, is never guessed at", () => {
  const plan = planFiling([
    row({ id: "a" }),
    row({ id: "b", noClient: true, suggestedProjectId: "p1" }),
  ]);
  assert.deepEqual(plan.file, []);
  assert.deepEqual(plan.unmatched, ["a", "b"]);
});

test("a set-aside call loses its project; waiting ones are untouched", () => {
  const plan = planFiling([
    row({ id: "a", status: "DISMISSED", projectId: "p1" }),
    row({ id: "b", status: "DISMISSED", suggestedProjectId: "p1" }),
    row({ id: "c", status: "PENDING", projectId: "p1" }),
  ]);
  assert.deepEqual(plan.unfile, [{ id: "a", projectId: "p1" }]);
  assert.deepEqual(plan.file, []);
});
