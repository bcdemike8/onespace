/**
 * The standard milestone calls of an Outreach implementation, offered on
 * every meeting's "Milestone call or task" box, above the project's tasks.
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
  key: "engage" | "amplify";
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
];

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
 */
export function milestoneLabel(value: string): string | null {
  if (!isMilestoneValue(value)) return null;
  const rest = value.slice(PREFIX.length);
  const colon = rest.indexOf(":");
  if (colon < 0) return null;
  const group = MILESTONE_GROUPS.find((g) => g.key === rest.slice(0, colon));
  const call = rest.slice(colon + 1);
  if (!group || !group.calls.includes(call)) return null;
  return `${group.labelPrefix} – ${call}`;
}
