"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { isAdmin, requireAdmin, requireUser } from "@/lib/auth";
import { dayStart } from "@/lib/dates";
import { MAX_SHIFT_DAYS, shiftDate, shiftDueDates } from "@/lib/schedule-shift";

export type ActionState = { error?: string; ok?: boolean; message?: string };

function refresh(projectId?: string) {
  revalidatePath("/", "layout");
  revalidatePath("/timesheet", "layout");
  revalidatePath("/projects", "layout");
  if (projectId) revalidatePath(`/projects/${projectId}`, "layout");
}

const taskSchema = z.object({
  projectId: z.string().trim().min(1),
  name: z.string().trim().min(1, "Give the task a name."),
  description: z.string().trim().max(4000).optional().nullable(),
  sectionId: z.string().trim().optional().nullable(),
  parentId: z.string().trim().optional().nullable(),
  assigneeId: z.string().trim().optional().nullable(),
  dueDate: z.string().trim().optional().nullable(),
  estimatedHours: z.string().trim().optional().nullable(),
});

const toHours = (v?: string | null) => {
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const toDate = (v?: string | null) =>
  v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? dayStart(v) : null;

export async function createTaskAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();

  const parsed = taskSchema.safeParse({
    projectId: formData.get("projectId"),
    name: formData.get("name"),
    description: formData.get("description"),
    sectionId: formData.get("sectionId"),
    parentId: formData.get("parentId"),
    assigneeId: formData.get("assigneeId"),
    dueDate: formData.get("dueDate"),
    estimatedHours: formData.get("estimatedHours"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const d = parsed.data;

  // Subtasks live in the parent's section and only nest one level: adding a
  // subtask to something that is already a subtask attaches it to the same
  // parent instead of building a tree nobody can read.
  let parentId: string | null = null;
  let sectionId = d.sectionId || null;
  if (d.parentId) {
    const parent = await db.task.findUnique({
      where: { id: d.parentId },
      select: { id: true, parentId: true, sectionId: true, projectId: true },
    });
    if (!parent || parent.projectId !== d.projectId) {
      return { error: "That parent task no longer exists." };
    }
    parentId = parent.parentId ?? parent.id;
    sectionId = parent.sectionId;
  }

  const last = await db.task.findFirst({
    where: parentId
      ? { parentId }
      : { projectId: d.projectId, sectionId, parentId: null },
    orderBy: { orderIndex: "desc" },
    select: { orderIndex: true },
  });

  await db.task.create({
    data: {
      projectId: d.projectId,
      sectionId,
      parentId,
      name: d.name,
      description: d.description || null,
      assigneeId: d.assigneeId || null,
      dueDate: toDate(d.dueDate),
      estimatedHours: toHours(d.estimatedHours),
      orderIndex: (last?.orderIndex ?? -1) + 1,
    },
  });

  refresh(d.projectId);
  return { ok: true };
}

export async function updateTaskAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();
  const id = String(formData.get("id") ?? "");

  const parsed = taskSchema.safeParse({
    projectId: formData.get("projectId"),
    name: formData.get("name"),
    description: formData.get("description"),
    sectionId: formData.get("sectionId"),
    assigneeId: formData.get("assigneeId"),
    dueDate: formData.get("dueDate"),
    estimatedHours: formData.get("estimatedHours"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const d = parsed.data;
  const status = String(formData.get("status") ?? "TODO") as
    | "TODO"
    | "IN_PROGRESS"
    | "BLOCKED"
    | "DONE";

  await db.task.update({
    where: { id },
    data: {
      name: d.name,
      description: d.description || null,
      sectionId: d.sectionId || null,
      assigneeId: d.assigneeId || null,
      dueDate: toDate(d.dueDate),
      estimatedHours: toHours(d.estimatedHours),
      status,
      completedAt: status === "DONE" ? new Date() : null,
    },
  });

  refresh(d.projectId);
  return { ok: true };
}

/** The one-click checkbox on every task list. */
export async function toggleTaskDoneAction(formData: FormData) {
  await requireUser();
  const id = String(formData.get("id") ?? "");

  const task = await db.task.findUnique({
    where: { id },
    select: { status: true, projectId: true },
  });
  if (!task) return;

  const done = task.status === "DONE";
  await db.task.update({
    where: { id },
    data: {
      status: done ? "TODO" : "DONE",
      completedAt: done ? null : new Date(),
    },
  });

  // Finishing a parent finishes what's under it — leaving open subtasks
  // beneath a ticked parent is just a lie in the open-task count. Reopening
  // deliberately doesn't reopen them: you may only be redoing one part.
  if (!done) {
    await db.task.updateMany({
      where: { parentId: id, status: { not: "DONE" } },
      data: { status: "DONE", completedAt: new Date() },
    });
  }

  refresh(task.projectId);
}

export async function setTaskStatusAction(formData: FormData) {
  await requireUser();
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!["TODO", "IN_PROGRESS", "BLOCKED", "DONE"].includes(status)) return;

  const task = await db.task.update({
    where: { id },
    data: {
      status: status as "TODO" | "IN_PROGRESS" | "BLOCKED" | "DONE",
      completedAt: status === "DONE" ? new Date() : null,
    },
    select: { projectId: true },
  });

  if (status === "DONE") {
    await db.task.updateMany({
      where: { parentId: id, status: { not: "DONE" } },
      data: { status: "DONE", completedAt: new Date() },
    });
  }

  refresh(task.projectId);
}

/**
 * Move a task's due date - or take it off - without opening the task. The
 * reschedule button on My work. An empty date clears it.
 */
export async function setTaskDueDateAction(formData: FormData): Promise<ActionState> {
  await requireUser();
  const id = String(formData.get("id") ?? "");
  const raw = String(formData.get("dueDate") ?? "").trim();

  if (raw && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return { error: "That isn't a date." };
  }

  const task = await db.task.findUnique({ where: { id }, select: { projectId: true } });
  if (!task) return { error: "That task no longer exists." };

  await db.task.update({ where: { id }, data: { dueDate: toDate(raw) } });

  refresh(task.projectId);
  return { ok: true };
}

/**
 * Edit a task's wording, due date, estimate and section from its row. Owner
 * and status have their own controls on the row, so they are left alone here
 * rather than overwritten with whatever the dialog happened to load.
 */
export async function editTaskAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();
  const id = String(formData.get("id") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { error: "Give the task a name." };

  const description = String(formData.get("description") ?? "").trim();
  if (description.length > 4000) {
    return { error: "That description is too long - keep it under 4,000 characters." };
  }

  const rawDue = String(formData.get("dueDate") ?? "").trim();
  if (rawDue && !/^\d{4}-\d{2}-\d{2}$/.test(rawDue)) {
    return { error: "That due date isn't a date." };
  }

  const rawHours = String(formData.get("estimatedHours") ?? "").trim();
  const estimatedHours = toHours(rawHours);
  if (rawHours && estimatedHours === null) {
    return { error: "The estimate has to be a number of hours." };
  }

  const task = await db.task.findUnique({
    where: { id },
    select: { projectId: true, sectionId: true, parentId: true },
  });
  if (!task) return { error: "That task no longer exists." };

  // The section picker is only on top-level tasks - a subtask lives wherever
  // its parent does - so its absence means "leave the section alone".
  let moveTo: { sectionId: string | null; orderIndex: number } | null = null;
  if (formData.has("sectionId") && !task.parentId) {
    const target = await sectionMove(
      task,
      String(formData.get("sectionId") ?? "").trim() || null,
    );
    if ("error" in target) return target;
    moveTo = target.move;
  }

  await db.$transaction([
    db.task.update({
      where: { id },
      data: {
        name,
        description: description || null,
        dueDate: toDate(rawDue),
        estimatedHours,
        ...(moveTo ?? {}),
      },
    }),
    // Subtasks go with their parent.
    ...(moveTo
      ? [db.task.updateMany({ where: { parentId: id }, data: { sectionId: moveTo.sectionId } })]
      : []),
  ]);

  refresh(task.projectId);
  return { ok: true };
}

/**
 * Where a top-level task lands when it moves to `sectionId` (null for the
 * unsectioned "Tasks" list): the bottom of that section. `move` is null when
 * it's already there.
 */
async function sectionMove(
  task: { projectId: string; sectionId: string | null },
  sectionId: string | null,
): Promise<{ error: string } | { move: { sectionId: string | null; orderIndex: number } | null }> {
  if (sectionId === task.sectionId) return { move: null };
  if (sectionId) {
    const section = await db.section.findUnique({
      where: { id: sectionId },
      select: { projectId: true },
    });
    if (!section || section.projectId !== task.projectId) {
      return { error: "That section no longer exists on this project." };
    }
  }
  const last = await db.task.findFirst({
    where: { projectId: task.projectId, sectionId, parentId: null },
    orderBy: { orderIndex: "desc" },
    select: { orderIndex: true },
  });
  return { move: { sectionId, orderIndex: (last?.orderIndex ?? -1) + 1 } };
}

/**
 * "Move to..." on a task row: put a top-level task, and its subtasks, at the
 * bottom of another section. An empty `sectionId` is the unsectioned list.
 */
export async function moveTaskToSectionAction(formData: FormData) {
  await requireUser();
  const id = String(formData.get("id") ?? "");
  const sectionId = String(formData.get("sectionId") ?? "").trim() || null;

  const task = await db.task.findUnique({
    where: { id },
    select: { projectId: true, sectionId: true, parentId: true },
  });
  if (!task || task.parentId) return;

  const target = await sectionMove(task, sectionId);
  if ("error" in target || !target.move) return;
  const move = target.move;

  await db.$transaction([
    db.task.update({ where: { id }, data: move }),
    db.task.updateMany({ where: { parentId: id }, data: { sectionId: move.sectionId } }),
  ]);

  refresh(task.projectId);
}

/**
 * Move every open task on a project by the same number of days - a late
 * kickoff, or a phase that slipped. The gaps between steps stay as the
 * template laid them out; finished tasks keep their dates.
 *
 * Optionally only the tasks due on or after a given day, and optionally the
 * project's own start and target dates with them.
 */
export async function shiftProjectDatesAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");

  const days = Number(String(formData.get("days") ?? "").trim());
  if (!Number.isInteger(days) || days === 0) {
    return { error: "Say how many days to move them - a whole number, not zero." };
  }
  if (Math.abs(days) > MAX_SHIFT_DAYS) {
    return { error: `That's more than ${MAX_SHIFT_DAYS} days - check the number.` };
  }

  const rawFrom = String(formData.get("onOrAfter") ?? "").trim();
  if (rawFrom && !/^\d{4}-\d{2}-\d{2}$/.test(rawFrom)) {
    return { error: "The \"due on or after\" date isn't a date." };
  }
  const onOrAfter = toDate(rawFrom);
  const moveProject = formData.get("moveProject") === "on";

  const project = await db.project.findUnique({
    where: { id: projectId },
    select: {
      startDate: true,
      dueDate: true,
      tasks: { select: { id: true, dueDate: true, status: true } },
    },
  });
  if (!project) return { error: "That project no longer exists." };

  const moves = shiftDueDates(project.tasks, days, onOrAfter);
  if (moves.length === 0 && !moveProject) {
    return {
      error: onOrAfter
        ? "No open task with a due date falls on or after that day."
        : "No open task on this project has a due date to move.",
    };
  }

  await db.$transaction([
    ...moves.map((m) =>
      db.task.update({ where: { id: m.id }, data: { dueDate: m.dueDate } }),
    ),
    ...(moveProject
      ? [
          db.project.update({
            where: { id: projectId },
            data: {
              startDate: shiftDate(project.startDate, days),
              dueDate: shiftDate(project.dueDate, days),
            },
          }),
        ]
      : []),
  ]);

  refresh(projectId);
  const which = `${moves.length} task${moves.length === 1 ? "" : "s"}`;
  const howFar = `${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"} ${days > 0 ? "later" : "earlier"}`;
  return {
    ok: true,
    message: `Moved ${which} ${howFar}${moveProject ? ", and the project's dates with them" : ""}.`,
  };
}

export async function setTaskAssigneeAction(formData: FormData) {
  await requireUser();
  const id = String(formData.get("id") ?? "");
  const assigneeId = String(formData.get("assigneeId") ?? "");

  const task = await db.task.update({
    where: { id },
    data: { assigneeId: assigneeId || null },
    select: { projectId: true },
  });

  refresh(task.projectId);
}

export async function deleteTaskAction(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");

  const task = await db.task.findUnique({
    where: { id },
    select: { projectId: true, _count: { select: { timeEntries: true } } },
  });
  if (!task) return;

  // Time already logged against a task is billing history. Only an admin may
  // remove it, and the entries survive on the project either way.
  if (task._count.timeEntries > 0 && !isAdmin(user)) return;

  await db.task.delete({ where: { id } });
  refresh(task.projectId);
}

// ----------------------------------------------------------------- sections

export async function createSectionAction(formData: FormData) {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  if (!projectId || !name) return;

  const last = await db.section.findFirst({
    where: { projectId },
    orderBy: { orderIndex: "desc" },
    select: { orderIndex: true },
  });

  await db.section.create({
    data: { projectId, name, orderIndex: (last?.orderIndex ?? -1) + 1 },
  });
  refresh(projectId);
}

export async function renameSectionAction(formData: FormData) {
  await requireUser();
  const id = String(formData.get("id") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  if (!id || !name) return;

  const section = await db.section.update({
    where: { id },
    data: { name },
    select: { projectId: true },
  });
  refresh(section.projectId);
}

/** Deleting a section keeps its tasks — they fall back to the unsectioned list. */
export async function deleteSectionAction(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const section = await db.section.findUnique({
    where: { id },
    select: { projectId: true },
  });
  if (!section) return;

  await db.task.updateMany({ where: { sectionId: id }, data: { sectionId: null } });
  await db.section.delete({ where: { id } });
  refresh(section.projectId);
}

export async function moveTaskAction(formData: FormData) {
  await requireUser();
  const id = String(formData.get("id") ?? "");
  const direction = String(formData.get("direction") ?? "");

  const task = await db.task.findUnique({
    where: { id },
    select: { id: true, projectId: true, sectionId: true, orderIndex: true },
  });
  if (!task) return;

  const neighbour = await db.task.findFirst({
    where: {
      projectId: task.projectId,
      sectionId: task.sectionId,
      orderIndex: direction === "up" ? { lt: task.orderIndex } : { gt: task.orderIndex },
    },
    orderBy: { orderIndex: direction === "up" ? "desc" : "asc" },
    select: { id: true, orderIndex: true },
  });
  if (!neighbour) return;

  await db.$transaction([
    db.task.update({ where: { id: task.id }, data: { orderIndex: neighbour.orderIndex } }),
    db.task.update({ where: { id: neighbour.id }, data: { orderIndex: task.orderIndex } }),
  ]);

  refresh(task.projectId);
}
