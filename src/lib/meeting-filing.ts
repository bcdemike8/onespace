/**
 * Which calls the one-off backfill files to a project, and which it takes
 * off one. Pure, so the rule can be tested without a database; the script
 * in scripts/backfill-meeting-projects.ts reads the rows and applies this.
 *
 * The rule, the same one the app now keeps for new calls:
 *
 *   - A logged call is filed to a project. One with a time entry goes with
 *     its entry's project; one logged by hand goes to the project the sync
 *     suggested. With no suggestion it is left for somebody to file by hand,
 *     never guessed at.
 *   - A call set aside - Removed, Cleared, Not billable, Internal - belongs
 *     to no project.
 */

export interface FilingRow {
  id: string;
  status: "PENDING" | "ACCEPTED" | "DISMISSED";
  noClient: boolean;
  projectId: string | null;
  suggestedProjectId: string | null;
  entryProjectId: string | null;
}

export interface FilingPlan {
  /** Logged calls to file, with the project each goes to and why. */
  file: { id: string; projectId: string; reason: "suggested" | "time entry" }[];
  /** Set-aside calls still carrying a project, to take off it. */
  unfile: { id: string; projectId: string }[];
  /** Logged by hand with nothing to go on: filed on the call's page. */
  unmatched: string[];
}

export function planFiling(rows: FilingRow[]): FilingPlan {
  const plan: FilingPlan = { file: [], unfile: [], unmatched: [] };
  for (const m of rows) {
    if (m.status === "DISMISSED") {
      if (m.projectId) plan.unfile.push({ id: m.id, projectId: m.projectId });
      continue;
    }
    if (m.status !== "ACCEPTED") continue;

    if (m.entryProjectId) {
      // Already logged through its card, so already filed - unless the entry
      // was moved since and the call wasn't.
      if (m.projectId !== m.entryProjectId) {
        plan.file.push({ id: m.id, projectId: m.entryProjectId, reason: "time entry" });
      }
      continue;
    }
    if (m.projectId) continue;
    if (m.suggestedProjectId && !m.noClient) {
      plan.file.push({ id: m.id, projectId: m.suggestedProjectId, reason: "suggested" });
    } else {
      plan.unmatched.push(m.id);
    }
  }
  return plan;
}
