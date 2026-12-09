import type { ProjectStatus } from "@prisma/client";

const ORDER: ProjectStatus[] = ["ACTIVE", "ON_HOLD", "COMPLETED", "ARCHIVED"];

const LABEL: Record<ProjectStatus, string> = {
  ACTIVE: "active",
  ON_HOLD: "on hold",
  COMPLETED: "completed",
  ARCHIVED: "archived",
};

/**
 * How many of these projects are in each status, as "6 active", "1 on hold",
 * in lifecycle order. Statuses with none are left out, so a list of only
 * Active projects reads "7 active", not "7 active · 0 on hold".
 */
export function statusCounts(projects: { status: ProjectStatus }[]): string[] {
  const n = new Map<ProjectStatus, number>();
  for (const p of projects) n.set(p.status, (n.get(p.status) ?? 0) + 1);
  return ORDER.filter((s) => n.has(s)).map((s) => `${n.get(s)} ${LABEL[s]}`);
}
