import type { Prisma } from "@prisma/client";

/**
 * Which projects' tasks show up as due or overdue: Active ones only.
 *
 * Putting a project on hold - like completing or archiving it - leaves its
 * open tasks open, on purpose: take it off hold and they are all still there.
 * Until then nobody is working them, so they are not due and not overdue for
 * anyone. My Work (Today, Upcoming, the counts and the Overdue card), the
 * Slack /today command and the daily Slack digest all use this, so the three
 * agree.
 */
export const DUE_TASK_PROJECT = {
  status: "ACTIVE",
} as const satisfies Prisma.ProjectWhereInput;
