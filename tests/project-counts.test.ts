import { test } from "node:test";
import assert from "node:assert/strict";
import { statusCounts } from "../src/lib/project-counts";

test("counts each status in lifecycle order", () => {
  assert.deepEqual(
    statusCounts([
      { status: "ON_HOLD" },
      { status: "ACTIVE" },
      { status: "ARCHIVED" },
      { status: "ACTIVE" },
      { status: "COMPLETED" },
    ]),
    ["2 active", "1 on hold", "1 completed", "1 archived"],
  );
});

test("leaves out statuses with none", () => {
  assert.deepEqual(statusCounts([{ status: "ACTIVE" }, { status: "ACTIVE" }]), [
    "2 active",
  ]);
  assert.deepEqual(statusCounts([{ status: "ON_HOLD" }]), ["1 on hold"]);
});

test("nothing for no projects", () => {
  assert.deepEqual(statusCounts([]), []);
});
