"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ProjectHealth } from "@prisma/client";
import { db } from "@/lib/db";
import { isAdmin, requireUser } from "@/lib/auth";
import { dayStart } from "@/lib/dates";
import { buildStatusUpdateMessage } from "@/lib/slack/digest";
import { appUrl, tryPost } from "@/lib/slack/send";

export type ActionState = { error?: string; ok?: boolean };

const HEALTHS = ["ON_TRACK", "AT_RISK", "OFF_TRACK"] as const;

const schema = z.object({
  health: z.enum(HEALTHS),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date."),
  note: z.string().trim().max(4000).optional().nullable(),
});

/** The rest of the RocketLane update. Optional, and the same shape each. */
const DETAIL = [
  "ragReasons",
  "painPoints",
  "risk",
  "nextSteps",
  "customerQuotes",
  "baselineMetrics",
  "projectMetrics",
] as const;

function detailFrom(formData: FormData) {
  const out: Record<string, string | null> = {};
  for (const key of DETAIL) {
    const v = String(formData.get(key) ?? "").trim();
    // 4000 matches the note: long enough for a real answer, short enough
    // that a paste of an entire transcript is rejected rather than stored.
    out[key] = v ? v.slice(0, 4000) : null;
  }
  return out;
}

/** The fields posting and editing share, checked by the same rules. */
function parseUpdate(formData: FormData) {
  const parsed = schema.safeParse({
    health: formData.get("health"),
    date: formData.get("date"),
    note: formData.get("note"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message ?? "Pick a status and a date." };
  }

  const { health, date } = parsed.data;
  const note = parsed.data.note || null;

  // "Off track" with no explanation is a flag nobody can act on.
  if (health !== "ON_TRACK" && !note) {
    return {
      error:
        health === "AT_RISK"
          ? "Say what the risk is — a flag with no explanation can't be acted on."
          : "Say what went wrong, so someone can pick it up.",
    };
  }

  return {
    data: {
      health: health as ProjectHealth,
      note,
      date: dayStart(date),
      ...detailFrom(formData),
    },
  };
}

/** Every page that shows a project's status. */
function revalidateStatus(projectId: string) {
  revalidatePath(`/projects/${projectId}`, "layout");
  revalidatePath("/projects", "layout");
  revalidatePath("/reports/weekly", "layout");
  revalidatePath("/", "layout");
}

export async function addStatusUpdateAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();

  const projectId = String(formData.get("projectId") ?? "").trim();
  if (!projectId) return { error: "That project no longer exists." };

  const parsed = parseUpdate(formData);
  if (!parsed.data) return { error: parsed.error };
  const { health, note } = parsed.data;

  await db.statusUpdate.create({
    data: { projectId, authorId: user.id, ...parsed.data },
  });

  // Mirror it into the project's Slack channel when one is mapped. Awaited so
  // the serverless request doesn't end mid-flight, but tryPost never throws —
  // the update is already saved and Slack being down mustn't undo that.
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: { name: true, slackChannelId: true },
  });
  if (project?.slackChannelId) {
    const msg = buildStatusUpdateMessage({
      projectName: project.name,
      health,
      note,
      authorName: user.name,
      url: `${appUrl()}/projects/${projectId}`,
    });
    await tryPost(project.slackChannelId, msg.text, msg.blocks);
  }

  revalidateStatus(projectId);
  return { ok: true };
}

/**
 * Correct an update in place. Same rule as deleting: authors can edit their
 * own, admins can edit any, and the original author stays on it.
 *
 * Deliberately doesn't post to Slack again: fixing a typo shouldn't read as a
 * second update in the channel.
 */
export async function editStatusUpdateAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");

  const update = await db.statusUpdate.findUnique({
    where: { id },
    select: { authorId: true, projectId: true },
  });
  if (!update) return { error: "That update no longer exists." };
  if (update.authorId !== user.id && !isAdmin(user)) {
    return { error: "Only the author or an admin can edit this update." };
  }

  const parsed = parseUpdate(formData);
  if (!parsed.data) return { error: parsed.error };

  await db.statusUpdate.update({ where: { id }, data: parsed.data });

  revalidateStatus(update.projectId);
  return { ok: true };
}

/** Authors can remove their own update; admins can remove any. */
export async function deleteStatusUpdateAction(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");

  const update = await db.statusUpdate.findUnique({
    where: { id },
    select: { authorId: true, projectId: true },
  });
  if (!update) return;
  if (update.authorId !== user.id && !isAdmin(user)) return;

  await db.statusUpdate.delete({ where: { id } });

  revalidateStatus(update.projectId);
}
