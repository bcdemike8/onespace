import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MILESTONE_GROUPS,
  isMilestoneValue,
  milestoneLabel,
  milestoneValue,
} from "@/lib/milestone-calls";
import { toProjectOption } from "@/app/(app)/meetings/project-options";

const [engage, amplify] = MILESTONE_GROUPS;

test("the two lists are Engage then Amplify, in the order given", () => {
  assert.equal(engage.label, "Outreach Engage milestone calls");
  assert.equal(engage.calls.length, 15);
  assert.equal(engage.calls[0], "Kickoff Call");
  assert.equal(engage.calls[14], "Office Hour Call");
  assert.equal(amplify.label, "Outreach Amplify milestone calls");
  assert.equal(amplify.calls.length, 9);
  assert.equal(amplify.calls[8], "Office Hours & Adoption Analysis Call");
});

test("no call name carries a double space or a stray one at the ends", () => {
  for (const g of MILESTONE_GROUPS) {
    for (const c of g.calls) {
      assert.equal(c, c.trim().replace(/\s+/g, " "), c);
    }
  }
});

test("a milestone value round-trips to the label on the time", () => {
  const v = milestoneValue(engage, "CRM Configuration Call 2");
  assert.ok(isMilestoneValue(v));
  assert.equal(milestoneLabel(v), "Engage – CRM Configuration Call 2");
  assert.equal(
    milestoneLabel(milestoneValue(amplify, "Kickoff & Planning Call")),
    "Amplify – Kickoff & Planning Call",
  );
});

test("Engage and Amplify calls never share a label", () => {
  const a = milestoneLabel("milestone:engage:Kickoff Call");
  const b = milestoneLabel("milestone:amplify:Kickoff & Planning Call");
  assert.notEqual(a, b);
});

test("anything not on the lists is refused, and a task id is not a milestone", () => {
  assert.equal(milestoneLabel("milestone:engage:Made Up Call"), null);
  assert.equal(milestoneLabel("milestone:salesloft:Kickoff Call"), null);
  assert.equal(milestoneLabel("milestone:"), null);
  assert.equal(isMilestoneValue("cmwwqaaf300007d405gmmpj48"), false);
  assert.equal(milestoneLabel("cmwwqaaf300007d405gmmpj48"), null);
});

test("project tasks come grouped by section, subtasks after their parent", () => {
  const section = (name: string, orderIndex: number) => ({ name, orderIndex });
  const option = toProjectOption({
    id: "p",
    name: "Implementation",
    billingType: "HOURLY",
    client: { name: "Acme" },
    tasks: [
      { id: "launch", name: "Go live", parentId: null, section: section("Launch", 3) },
      { id: "kick", name: "Kickoff deck", parentId: null, section: section("Kickoff", 1) },
      { id: "kick-sub", name: "Send agenda", parentId: "kick", section: section("Kickoff", 1) },
      { id: "loose", name: "Loose task", parentId: null, section: null },
      { id: "orphan", name: "Child of a done task", parentId: "done-parent", section: section("Launch", 3) },
    ],
  });

  assert.deepEqual(
    option.tasks.map((t) => [t.id, t.group, t.subtask]),
    [
      ["loose", "Project tasks", false],
      ["kick", "Project tasks · Kickoff", false],
      ["kick-sub", "Project tasks · Kickoff", true],
      ["launch", "Project tasks · Launch", false],
      ["orphan", "Project tasks · Launch", false],
    ],
  );
  assert.equal(option.clientName, "Acme");
});
