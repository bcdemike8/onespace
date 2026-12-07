import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MILESTONE_GROUPS,
  SALESLOFT_DIFY_TEMPLATE,
  isMilestoneValue,
  milestoneGroupsFor,
  milestoneKeysFor,
  milestoneLabel,
  milestoneValue,
} from "@/lib/milestone-calls";
import { toProjectOption } from "@/app/(app)/meetings/project-options";

const [engage, amplify, salesloft] = MILESTONE_GROUPS;

test("the lists are Engage, Amplify then Salesloft, in the order given", () => {
  assert.equal(engage.label, "Outreach Engage milestone calls");
  assert.equal(engage.calls.length, 16);
  assert.equal(engage.calls[1], "Kickoff Call");
  assert.equal(engage.calls[15], "Office Hour Call");
  assert.equal(amplify.label, "Outreach Amplify milestone calls");
  assert.equal(amplify.calls.length, 10);
  assert.equal(amplify.calls[1], "Kickoff & Planning Call");
  assert.equal(amplify.calls[9], "Office Hours & Adoption Analysis Call");
  assert.equal(salesloft.label, "Salesloft Milestone Calls and Hours");
  assert.deepEqual(salesloft.calls, [
    "AE Handoff Call",
    "Kickoff",
    "Workflow",
    "Content Workshop",
    "DIFY Hours",
    "Configuration Checkpoint",
    "Fundamental Training",
    "Advanced Training",
    "User Q&A",
    "Admin Analytics session",
    "Weekly Meetings",
    "Weekly Emails & Communications",
  ]);
});

test("every list opens with the AE Handoff Call", () => {
  for (const g of MILESTONE_GROUPS) assert.equal(g.calls[0], "AE Handoff Call", g.key);
});

test("a Do-It-For-You project gets only the Salesloft list; the rest get Outreach's", () => {
  assert.deepEqual(milestoneKeysFor(SALESLOFT_DIFY_TEMPLATE), ["salesloft"]);
  assert.deepEqual(milestoneKeysFor("Amplify Core (1-19 seats)"), ["engage", "amplify"]);
  assert.deepEqual(milestoneKeysFor(null), ["engage", "amplify"]);
  assert.deepEqual(milestoneKeysFor(undefined), ["engage", "amplify"]);
  assert.deepEqual(
    milestoneGroupsFor(["amplify", "engage"]).map((g) => g.key),
    ["engage", "amplify"],
  );
});

test("a call is refused on a project whose box doesn't offer its list", () => {
  const kickoff = milestoneValue(salesloft, "Kickoff");
  assert.equal(milestoneLabel(kickoff, ["salesloft"]), "Salesloft – Kickoff");
  assert.equal(milestoneLabel(kickoff, ["engage", "amplify"]), null);
  const engageKickoff = milestoneValue(engage, "Kickoff Call");
  assert.equal(milestoneLabel(engageKickoff, ["salesloft"]), null);
  assert.equal(milestoneLabel(engageKickoff, ["engage", "amplify"]), "Engage – Kickoff Call");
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

test("the same call on different lists never shares a label", () => {
  const labels = MILESTONE_GROUPS.map((g) => milestoneLabel(milestoneValue(g, "AE Handoff Call")));
  assert.deepEqual(labels, [
    "Engage – AE Handoff Call",
    "Amplify – AE Handoff Call",
    "Salesloft – AE Handoff Call",
  ]);
});

test("anything not on the lists is refused, and a task id is not a milestone", () => {
  assert.equal(milestoneLabel("milestone:engage:Made Up Call"), null);
  assert.equal(milestoneLabel("milestone:salesloft:Kickoff Call"), null);
  assert.equal(milestoneLabel("milestone:hubspot:Kickoff"), null);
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
  assert.deepEqual(option.milestones, ["engage", "amplify"]);
});

test("a project made from the Do-It-For-You template offers the Salesloft list", () => {
  const option = toProjectOption({
    id: "p",
    name: "D2L DIFY",
    billingType: "HOURLY",
    client: null,
    template: { name: SALESLOFT_DIFY_TEMPLATE },
    tasks: [],
  });
  assert.deepEqual(option.milestones, ["salesloft"]);
});
