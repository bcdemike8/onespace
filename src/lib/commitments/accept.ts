/**
 * Turning a waiting action item into a project task - exactly once.
 *
 * Two "Add it" clicks arriving together (a double-click, two open tabs)
 * used to both see the item waiting and both create a task. Now the item is
 * claimed first, by moving it from waiting to added only if it is still
 * waiting, in the same transaction as the task. The database lets one
 * request through; the other waits, finds the item already added, and
 * creates nothing.
 *
 * Takes the Prisma client as an argument so the concurrency test can run it
 * against a test database.
 */
import type { PrismaClient } from "@prisma/client";

export interface NewTask {
  projectId: string;
  name: string;
  assigneeId: string;
  dueDate: Date | null;
  description: string;
  /** "Done" on the card: the work is already finished, so it lands done. */
  status?: "DONE";
  completedAt?: Date;
}

/** Time spent on it, logged against the new task in the same step. */
export interface NewTime {
  userId: string;
  date: Date;
  minutes: number;
  billRateCents: number;
  costRateCents: number;
  billable: boolean;
}

/**
 * Create the task and mark the item (and any copies of it) as added.
 * Returns the new task's id, or null when another request got there first.
 */
export async function addTaskOnce(
  db: PrismaClient,
  primaryId: string,
  copyIds: string[],
  task: NewTask,
  time?: NewTime,
): Promise<string | null> {
  return db.$transaction(async (tx) => {
    const claim = await tx.commitment.updateMany({
      where: { id: primaryId, status: "PENDING" },
      data: { status: "ACCEPTED" },
    });
    if (claim.count === 0) return null;

    const created = await tx.task.create({ data: task });
    // In the same transaction, so a lost race logs no orphan time either.
    if (time) {
      await tx.timeEntry.create({
        data: {
          ...time,
          taskId: created.id,
          projectId: task.projectId,
          source: "MANUAL",
        },
      });
    }
    await tx.commitment.update({
      where: { id: primaryId },
      data: { taskId: created.id },
    });
    // The same undertaking said on another call is the same task.
    if (copyIds.length > 0) {
      await tx.commitment.updateMany({
        where: { id: { in: copyIds }, status: "PENDING" },
        data: { status: "ACCEPTED" },
      });
    }
    return created.id;
  });
}
