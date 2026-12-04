/**
 * Moving a project's schedule when it kicks off late, or a phase slips.
 *
 * Everything still to do moves by the same number of days, so the gaps
 * between steps the template laid out stay as they were. Finished tasks
 * keep their dates: they are a record of what happened, and moving them
 * would make a late project look as if it had been on time.
 *
 * Dates are calendar days at UTC midnight, as everywhere else here.
 */

import { DAY_MS } from "@/lib/dates";

/** The longest move accepted, either way: ten years is a typo, not a slip. */
export const MAX_SHIFT_DAYS = 730;

/** Whole days from one `YYYY-MM-DD` to another; negative if `to` is earlier. */
export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / DAY_MS);
}

export interface ShiftableTask {
  id: string;
  dueDate: Date | null;
  status: string;
}

/**
 * The new due date for every task that moves.
 *
 * Only open tasks with a date move. With `onOrAfter`, only those due on or
 * after that day: the way to push back the rest of a project without
 * touching the steps that already happened on time.
 */
export function shiftDueDates(
  tasks: ShiftableTask[],
  days: number,
  onOrAfter: Date | null = null,
): { id: string; dueDate: Date }[] {
  if (!Number.isInteger(days) || days === 0) return [];
  return tasks
    .filter(
      (t): t is ShiftableTask & { dueDate: Date } =>
        t.dueDate !== null &&
        t.status !== "DONE" &&
        (onOrAfter === null || t.dueDate >= onOrAfter),
    )
    .map((t) => ({
      id: t.id,
      dueDate: new Date(t.dueDate.getTime() + days * DAY_MS),
    }));
}

/** A date moved by `days`, or null left as null. */
export const shiftDate = (date: Date | null, days: number): Date | null =>
  date === null ? null : new Date(date.getTime() + days * DAY_MS);
