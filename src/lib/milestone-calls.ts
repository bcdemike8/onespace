/**
 * The milestone calls offered on a meeting's "Milestone call or task" box,
 * above the project's tasks. Which lists a project gets depends on its
 * template: a Salesloft Do-It-For-You project gets the Salesloft list on its
 * own; every other project - any other template, or none - gets the Outreach
 * Engage and Amplify lists.
 *
 * Picking one labels the logged time with it ("Engage – Kickoff Call"); it
 * does not make a task or complete one. Projects that already have a task
 * for a call keep it, and the team marks it done as before.
 *
 * The order here is the order in the box. Renaming a call changes the label
 * on new time only; time already logged keeps the name it was logged under.
 */

export interface MilestoneGroup {
  /** Stable, in the select's value: never change it once in use. */
  key: "engage" | "amplify" | "salesloft";
  /** The heading in the dropdown. */
  label: string;
  /** What goes before the call's name on the time's label. */
  labelPrefix: string;
  calls: string[];
}

export const MILESTONE_GROUPS: MilestoneGroup[] = [
  {
    key: "engage",
    label: "Outreach Engage milestone calls",
    labelPrefix: "Engage",
    calls: [
      "AE Handoff Call",
      "Kickoff Call",
      "Workflow Interview Call",
      "Content Strategy Call",
      "CRM Configuration Call 1",
      "CRM Configuration Call 2",
      "CRM Configuration Testing Call",
      "Content Workshop Call",
      "Governance Configuration Call 1",
      "Governance Configuration Call 2",
      "Pre-Launch Checkpoint Call",
      "Training Consultation Call",
      "End User Training 1 Call",
      "End User Training 2 Call",
      "Manager Training Call",
      "Office Hour Call",
    ],
  },
  {
    key: "amplify",
    label: "Outreach Amplify milestone calls",
    labelPrefix: "Amplify",
    calls: [
      "AE Handoff Call",
      "Kickoff & Planning Call",
      "Workflow Design & GTM AI Strategy Session Call",
      "Integrations & Configuration Part I Call",
      "Receive Feedback Part I & Configuration Part II Call",
      "Implementation Feedback Part I Call",
      "Feedback Optimization Part II Call",
      "Evaluation & Change Readiness Call",
      "Team Enablement Call",
      "Office Hours & Adoption Analysis Call",
    ],
  },
  {
    key: "salesloft",
    label: "Salesloft Milestone Calls and Hours",
    labelPrefix: "Salesloft",
    calls: [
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
    ],
  },
];

export type MilestoneGroupKey = MilestoneGroup["key"];

/**
 * The template whose projects get the Salesloft list instead of the Outreach
 * ones. Matched by name: the template's migration recreates it with a fresh
 * id, so the name is what stays put.
 */
export const SALESLOFT_DIFY_TEMPLATE = "Salesloft — Do-It-For-You Onboarding";

/** The lists a project's box offers, from the name of its template. */
export function milestoneKeysFor(templateName: string | null | undefined): MilestoneGroupKey[] {
  return templateName === SALESLOFT_DIFY_TEMPLATE ? ["salesloft"] : ["engage", "amplify"];
}

/** The groups for those keys, in MILESTONE_GROUPS' order. */
export function milestoneGroupsFor(keys: readonly MilestoneGroupKey[]): MilestoneGroup[] {
  return MILESTONE_GROUPS.filter((g) => keys.includes(g.key));
}

const PREFIX = "milestone:";

/** The select value for one call: "milestone:engage:Kickoff Call". */
export function milestoneValue(group: MilestoneGroup, call: string): string {
  return `${PREFIX}${group.key}:${call}`;
}

/** Whether a submitted task value is a milestone call rather than a task id. */
export function isMilestoneValue(value: string): boolean {
  return value.startsWith(PREFIX);
}

/**
 * The label a milestone value stands for - "Engage – Kickoff Call" - or null
 * when it isn't one of the calls above (an old form, a typo, a forgery).
 *
 * Pass `allowed` to accept only the lists one project offers, so a form left
 * open on an Outreach project can't log an Engage call to a Salesloft one.
 */
export function milestoneLabel(
  value: string,
  allowed: readonly MilestoneGroupKey[] = MILESTONE_GROUPS.map((g) => g.key),
): string | null {
  if (!isMilestoneValue(value)) return null;
  const rest = value.slice(PREFIX.length);
  const colon = rest.indexOf(":");
  if (colon < 0) return null;
  const group = milestoneGroupsFor(allowed).find((g) => g.key === rest.slice(0, colon));
  const call = rest.slice(colon + 1);
  if (!group || !group.calls.includes(call)) return null;
  return `${group.labelPrefix} – ${call}`;
}
