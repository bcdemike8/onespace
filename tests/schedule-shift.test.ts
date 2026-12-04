import test from "node:test";
import assert from "node:assert/strict";
import { daysBetween, shiftDate, shiftDueDates } from "../src/lib/schedule-shift";
import { dayStart } from "../src/lib/dates";

const iso = (d: Date) => d.toISOString().slice(0, 10);

const tasks = [
  { id: "kickoff", dueDate: dayStart("2026-11-10"), status: "DONE" },
  { id: "deliverables", dueDate: dayStart("2026-11-17"), status: "TODO" },
  { id: "sync", dueDate: dayStart("2026-12-03"), status: "IN_PROGRESS" },
  { id: "undated", dueDate: null, status: "TODO" },
];

test("open tasks with a date move by the same amount; finished and undated ones don't", () => {
  const moved = shiftDueDates(tasks, 14);
  assert.deepEqual(
    moved.map((m) => [m.id, iso(m.dueDate)]),
    [
      ["deliverables", "2026-12-01"],
      ["sync", "2026-12-17"],
    ],
  );
});

test("moving earlier works the same way", () => {
  const moved = shiftDueDates(tasks, -3);
  assert.deepEqual(
    moved.map((m) => iso(m.dueDate)),
    ["2026-11-14", "2026-11-30"],
  );
});

test("only tasks due on or after a day move when one is given", () => {
  const moved = shiftDueDates(tasks, 7, dayStart("2026-11-20"));
  assert.deepEqual(moved.map((m) => m.id), ["sync"]);
});

test("zero or a fraction of a day moves nothing", () => {
  assert.equal(shiftDueDates(tasks, 0).length, 0);
  assert.equal(shiftDueDates(tasks, 1.5).length, 0);
});

test("a move crosses month and year ends cleanly", () => {
  const [m] = shiftDueDates(
    [{ id: "x", dueDate: dayStart("2026-12-28"), status: "TODO" }],
    7,
  );
  assert.equal(iso(m.dueDate), "2027-01-04");
});

test("days between two dates, either way", () => {
  assert.equal(daysBetween("2026-11-10", "2026-12-01"), 21);
  assert.equal(daysBetween("2026-12-01", "2026-11-10"), -21);
  assert.equal(daysBetween("2026-03-01", "2026-03-31"), 30);
});

test("the project's own dates move with it, and an empty one stays empty", () => {
  assert.equal(iso(shiftDate(dayStart("2026-11-10"), 21)!), "2026-12-01");
  assert.equal(shiftDate(null, 21), null);
});
