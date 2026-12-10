"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db";
import { addedMessage, primaryFirst } from "@/lib/domains";
import { isAdmin, requireAdmin, requireUser } from "@/lib/auth";
import { resolveRates } from "@/lib/rates";
import { assertUnlocked } from "@/lib/lock";
import { dayInZone } from "@/lib/dates";
import { parseDuration } from "@/lib/format";
import { googleConfigured } from "@/lib/google/auth";
import { forgetUnmapped, orgTimezone, syncCalendars } from "@/lib/google/sync";
import { meetingsFromBound, onOrAfterStart } from "@/lib/meetings-start";
import { isMilestoneValue, milestoneKeysFor, milestoneLabel } from "@/lib/milestone-calls";

export type ActionState = { error?: string; ok?: boolean; message?: string };

const REVALIDATE = ["/", "/meetings", "/timesheet", "/reports", "/projects"];
const refresh = () => REVALIDATE.forEach((p) => revalidatePath(p, "layout"));

/**
 * A call set aside - Remove, Clear, Not billable, Internal, the backlog -
 * belongs to no project. Only a logged call is filed to one, so a project's
 * Calls are the calls somebody said were that project's work.
 */
const UNFILED = { projectId: null };

// ------------------------------------------------------------------- sync

/**
 * Pull calendars now. Anyone may sync their own; only an admin may pull
 * everybody's, because that reads seven people's diaries in one click.
 */
export async function syncCalendarAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const everyone = formData.get("scope") === "all";
  if (everyone && !isAdmin(user)) {
    return { error: "Only an admin can sync everyone's calendar." };
  }

  try {
    const r = await syncCalendars(everyone ? {} : { userId: user.id });
    refresh();

    if (r.people === 0 && r.failed.length > 0) {
      return { error: r.failed[0].error };
    }

    // The one failure that looks like every other failure: no domains at all.
    // Listing the domains it didn't recognise implies some are recognised,
    // which sends you looking for a subtle mismatch that isn't there.
    if (r.mappedDomains === 0) {
      return {
        error: `No client has an email domain yet, so nothing can match — ${r.seen} meetings were read and all of them skipped. Add domains on the Clients page, or run sql/onespace-client-domains-filled.sql.`,
      };
    }

    const bits = [
      `${r.created} new meeting${r.created === 1 ? "" : "s"}`,
      `${r.matched} matched to a project`,
    ];
    if (r.settled > 0) bits.push(`${r.settled} already dealt with`);
    if (r.skipped > 0) bits.push(`${r.skipped} skipped with no client in the room`);
    if (r.failed.length > 0) {
      bits.push(`couldn't read ${r.failed.map((f) => f.name).join(", ")}`);
    }
    const hint =
      r.unrecognised.length > 0
        ? ` Most-seen unmapped domains: ${r.unrecognised
            .slice(0, 5)
            .map((u) => `${u.domain} (${u.meetings})`)
            .join(", ")}.`
        : "";

    return { ok: true, message: `${bits.join(", ")}.${hint}` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "The calendar sync failed." };
  }
}

// -------------------------------------------------------------- decisions

const acceptSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().trim().min(1, "Pick a project."),
  taskId: z.string().trim().optional().nullable(),
  duration: z.string().trim().min(1, "Enter how long it took."),
  notes: z.string().trim().max(1000).optional().nullable(),
  billable: z.string().optional().nullable(),
});

/**
 * Turn a suggested meeting into real time.
 *
 * The date comes from the meeting's start in the org's timezone, not from
 * anything the form says: a 4pm Central call is Central's Tuesday even when
 * the server thinks it is already Wednesday.
 */
export async function acceptMeetingAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();

  const parsed = acceptSchema.safeParse({
    id: formData.get("id"),
    projectId: formData.get("projectId"),
    taskId: formData.get("taskId") || null,
    duration: formData.get("duration"),
    notes: formData.get("notes"),
    billable: formData.get("billable"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const meeting = await db.meeting.findUnique({
    where: { id: parsed.data.id },
    select: { id: true, userId: true, status: true, startsAt: true, title: true },
  });
  if (!meeting) return { error: "That meeting is no longer here." };
  if (meeting.userId !== user.id && !isAdmin(user)) {
    return { error: "That's someone else's calendar." };
  }
  if (meeting.status === "ACCEPTED") {
    return { error: "That meeting is already on a timesheet." };
  }

  const minutes = parseDuration(parsed.data.duration);
  if (minutes === null || minutes <= 0) {
    return { error: "That duration didn't make sense. Try 1.5, 1:30 or 90m." };
  }
  if (minutes > 24 * 60) return { error: "That's more than 24 hours." };

  const date = dayInZone(meeting.startsAt, await orgTimezone());
  try {
    await assertUnlocked(date);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "That period is closed." };
  }

  // An unticked checkbox submits nothing at all, so its absence IS the
  // answer rather than the absence of one. Reading it as "no opinion" and
  // falling back to the project default meant unticking Billable did
  // nothing: every accepted meeting was logged billable whatever the box
  // said. The card always renders the box unless the project is
  // non-billable, and there resolveRates forces false anyway.
  const billable = formData.get("billable") === "on";
  const rates = await resolveRates(meeting.userId, parsed.data.projectId, billable);

  // The Task box holds either a task id or a milestone call. A task has to
  // be one of this project's - the box is filled per project, but nothing
  // stopped a stale form sending another project's task with this one.
  // A milestone call has to be on one of the lists this project offers: a
  // Salesloft Do-It-For-You project takes only Salesloft calls, every other
  // project only Engage and Amplify ones.
  const picked = parsed.data.taskId || null;
  let milestone: string | null = null;
  if (picked && isMilestoneValue(picked)) {
    const project = await db.project.findUnique({
      where: { id: parsed.data.projectId },
      select: { template: { select: { name: true } } },
    });
    milestone = milestoneLabel(picked, milestoneKeysFor(project?.template?.name));
    if (!milestone) {
      return { error: "That milestone call isn't on this project's list. Pick it again." };
    }
  }
  if (picked && !milestone) {
    const task = await db.task.findUnique({ where: { id: picked }, select: { projectId: true } });
    if (!task || task.projectId !== parsed.data.projectId) {
      return { error: "That task isn't on this project. Pick it again." };
    }
  }

  // One transaction: an entry without its link would be re-suggested on the
  // next sync and booked twice.
  // A milestone call is a label on the time, not a task: it makes none and
  // completes none. The team closes the project's own tasks themselves.
  const taskId = milestone ? null : picked;

  await db.$transaction(async (tx) => {
    const entry = await tx.timeEntry.create({
      data: {
        userId: meeting.userId,
        projectId: parsed.data.projectId,
        taskId,
        milestoneCall: milestone,
        date,
        minutes,
        notes: parsed.data.notes || meeting.title,
        source: "MANUAL",
        ...rates,
      },
    });

    await tx.meeting.update({
      where: { id: meeting.id },
      data: {
        status: "ACCEPTED",
        projectId: parsed.data.projectId,
        taskId,
        timeEntryId: entry.id,
        loggedByHand: false,
        setAside: null,
      },
    });
  });

  refresh();
  return { ok: true };
}

export async function dismissMeetingAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");

  const meeting = await db.meeting.findUnique({
    where: { id },
    select: { userId: true },
  });
  if (!meeting) return;
  if (meeting.userId !== user.id && !isAdmin(user)) return;

  await db.meeting.update({
    where: { id },
    data: { status: "DISMISSED", setAside: null, ...UNFILED },
  });
  refresh();
}

/**
 * Set aside a named handful of your own waiting meetings - My Work's
 * "Set all aside". By id rather than by date, so it only ever touches the
 * rows that were on the screen when it was pressed.
 */
export async function dismissMeetingsAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const ids = formData.getAll("id").map(String).filter(Boolean);
  if (ids.length === 0) return { ok: true };

  const { count } = await db.meeting.updateMany({
    where: { id: { in: ids }, userId: user.id, status: "PENDING" },
    data: { status: "DISMISSED", setAside: null, ...UNFILED },
  });
  refresh();
  return { ok: true, message: `Set aside ${count} meeting${count === 1 ? "" : "s"}.` };
}

/**
 * Set aside, in one go, every waiting meeting from before a
 * day. The backlog this clears ran to a hundred-odd calls, months old, that
 * nobody was ever going to log one at a time - and while they sat there the
 * count on My Work meant nothing. They go where "Not billable work" puts
 * things, not away: each can still be brought back with "Log it after all".
 *
 * Your own by default. An admin may pass scope=all to do it for the whole
 * team - the one-off retroactive clean-up, so everybody starts from the last
 * fortnight. Nothing is deleted either way: each person still sees their own
 * set-aside calls on the Meetings tab and can bring any of them back.
 */
export async function dismissMeetingsBeforeAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const everyone = formData.get("scope") === "all";
  if (everyone && !isAdmin(user)) {
    return { error: "Only an admin can clear everyone's meetings." };
  }
  const owner = everyone ? {} : { userId: user.id };
  const raw = String(formData.get("before") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { error: "Pick a day." };

  const zone = await orgTimezone();
  const cutoff = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(cutoff.getTime())) return { error: "Pick a day." };

  // Which day a call falls on depends on the zone, so the comparison is done
  // on the day, not the instant. A day either side covers every offset.
  const candidates = await db.meeting.findMany({
    where: {
      ...owner,
      status: "PENDING",
      startsAt: {
        gte: meetingsFromBound(),
        lt: new Date(cutoff.getTime() + 86_400_000),
        lte: new Date(),
      },
    },
    select: { id: true, startsAt: true },
  });
  // Calls before the Meetings tab's start date aren't shown anywhere, so
  // they aren't in the count the button showed either.
  const ids = candidates
    .filter((m) => onOrAfterStart(m.startsAt, zone))
    .filter((m) => dayInZone(m.startsAt, zone) < cutoff)
    .map((m) => m.id);

  if (ids.length === 0) return { ok: true, message: "Nothing waiting from before then." };

  await db.meeting.updateMany({
    where: { id: { in: ids }, ...owner, status: "PENDING" },
    // Labelled Cleared, not Not billable: nobody looked at these one by one,
    // so the All view shouldn't claim anybody decided they weren't billable.
    data: { status: "DISMISSED", setAside: "BACKLOG", ...UNFILED },
  });
  refresh();
  return {
    ok: true,
    message: `Cleared ${ids.length} meeting${ids.length === 1 ? "" : "s"}${
      everyone ? " across the team" : ""
    }. They're under All, labelled Cleared, if any turn out to be billable after all.`,
  };
}

/**
 * "Already logged": the time for these calls is on the timesheet already,
 * put there by hand, so take them off the list as logged - not as "not
 * billable", which is what people were pressing for want of anything else.
 *
 * No time entry is created (that would book the hour twice) and none is
 * linked, so undoing it later can never delete time somebody typed in.
 * Waiting calls and set-aside ones both qualify; a call already logged
 * through the card is left as it is. Your own, or anyone's for an admin,
 * same as Not billable.
 */
export async function markMeetingsLoggedAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const ids = formData.getAll("id").map(String).filter(Boolean);
  if (ids.length === 0) return { ok: true };

  // Filed to the project it was headed for - the one already on it, or the
  // one the sync suggested - so a call logged by hand still shows on that
  // project's page. Wrong, it can be changed on the call's own page.
  const rows = await db.meeting.findMany({
    where: {
      id: { in: ids },
      status: { in: ["PENDING", "DISMISSED"] },
      ...(isAdmin(user) ? {} : { userId: user.id }),
    },
    select: { id: true, projectId: true, suggestedProjectId: true },
  });
  const results = await db.$transaction(
    rows.map((m) =>
      db.meeting.updateMany({
        // Status again, so a call logged through its card in the meantime
        // isn't overwritten.
        where: { id: m.id, status: { in: ["PENDING", "DISMISSED"] } },
        data: {
          status: "ACCEPTED",
          loggedByHand: true,
          timeEntryId: null,
          setAside: null,
          projectId: m.projectId ?? m.suggestedProjectId,
        },
      }),
    ),
  );
  const count = results.reduce((n, r) => n + r.count, 0);
  refresh();
  if (count === 0) return { error: "Nothing changed - it may already be logged." };
  return {
    ok: true,
    message: `Marked ${count} meeting${count === 1 ? "" : "s"} as already logged.`,
  };
}

/**
 * Remove: not work at all - a focus block, a doctor's appointment, a
 * commute. It leaves every list and every count, and the sync leaves it
 * alone from then on, because the sync never re-opens a decided meeting.
 * Nothing is deleted: All has "Show removed" with Put back on each.
 *
 * Anything not on a timesheet through its own entry can be removed. One
 * that is has to be marked not billable first, so no time disappears as a
 * side effect of tidying the list.
 */
export async function removeMeetingsAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const ids = formData.getAll("id").map(String).filter(Boolean);
  if (ids.length === 0) return { ok: true };

  const { count } = await db.meeting.updateMany({
    where: {
      id: { in: ids },
      timeEntryId: null,
      ...(isAdmin(user) ? {} : { userId: user.id }),
    },
    data: { status: "DISMISSED", setAside: "REMOVED", loggedByHand: false, ...UNFILED },
  });
  refresh();
  if (count === 0) {
    return { error: "This one has time on the timesheet. Mark it not billable first." };
  }
  return { ok: true, message: `Removed ${count} meeting${count === 1 ? "" : "s"}.` };
}

/** Put a removed meeting back on the list to be dealt with. */
export async function restoreMeetingAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  await db.meeting.updateMany({
    where: { id, setAside: "REMOVED", ...(isAdmin(user) ? {} : { userId: user.id }) },
    data: { status: "PENDING", setAside: null },
  });
  refresh();
}

/**
 * Change a meeting's outcome from the All view, the running list of every
 * call and what became of it.
 *
 * - "not-billable": a waiting call is set aside; a logged one loses its time
 *   entry and is set aside, so the hour isn't left behind on the timesheet.
 *   A closed month refuses, same as anywhere else that deletes time.
 * - "log": a set-aside call goes back to waiting and you land on its page to
 *   log it. Straight there, because a call from two months ago put back in
 *   the list would otherwise be out of sight of the Last 2 weeks view.
 */
export async function setMeetingOutcomeAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  const intent = String(formData.get("intent") ?? "");

  const meeting = await db.meeting.findUnique({
    where: { id },
    select: {
      userId: true,
      status: true,
      timeEntryId: true,
      timeEntry: { select: { date: true } },
    },
  });
  if (!meeting) return { error: "That meeting no longer exists." };
  if (meeting.userId !== user.id && !isAdmin(user)) {
    return { error: "Only its owner or an admin can change this meeting." };
  }

  if (intent === "not-billable") {
    // Already set aside - Cleared or Removed - so this is someone looking at
    // it and confirming: it becomes a plain Not billable.
    if (meeting.status === "DISMISSED") {
      await db.meeting.update({ where: { id }, data: { setAside: null, ...UNFILED } });
      refresh();
      return { ok: true };
    }
    if (meeting.timeEntry) {
      try {
        await assertUnlocked(meeting.timeEntry.date);
      } catch (e) {
        return { error: e instanceof Error ? e.message : "That month is closed." };
      }
    }
    await db.$transaction(async (tx) => {
      await tx.meeting.update({
        where: { id },
        data: {
          status: "DISMISSED",
          timeEntryId: null,
          loggedByHand: false,
          setAside: null,
          ...UNFILED,
        },
      });
      if (meeting.timeEntryId) {
        await tx.timeEntry.delete({ where: { id: meeting.timeEntryId } });
      }
    });
    refresh();
    return { ok: true };
  }

  if (intent === "log") {
    if (meeting.status === "DISMISSED") {
      await db.meeting.update({ where: { id }, data: { status: "PENDING", setAside: null } });
      refresh();
    }
    redirect(`/meetings/${id}`);
  }

  return { error: "Unknown change." };
}

/**
 * Put a meeting back in the list.
 *
 * An accepted one takes its time entry with it, so undo really is undo rather
 * than leaving an orphan hour behind. Locked months refuse, same as anywhere
 * else that deletes time.
 */
export async function reopenMeetingAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");

  const meeting = await db.meeting.findUnique({
    where: { id },
    select: { userId: true, timeEntryId: true, timeEntry: { select: { date: true } } },
  });
  if (!meeting) return;
  if (meeting.userId !== user.id && !isAdmin(user)) return;

  if (meeting.timeEntry) await assertUnlocked(meeting.timeEntry.date);

  await db.$transaction(async (tx) => {
    await tx.meeting.update({
      where: { id },
      data: { status: "PENDING", timeEntryId: null, loggedByHand: false, setAside: null },
    });
    if (meeting.timeEntryId) {
      await tx.timeEntry.delete({ where: { id: meeting.timeEntryId } });
    }
  });

  refresh();
}

/**
 * Change which project a logged call is filed to, from the call's own page.
 *
 * Its time entry moves with it, so the call and the timesheet never
 * disagree about whose work it was: the rates are worked out again for the
 * new project, and the task is cleared because a task belongs to one
 * project. A closed month refuses, same as any other change to time.
 *
 * "No project" is only for a call logged by hand - one with an entry of its
 * own needs a project for that entry, and is marked Not billable instead.
 */
export async function moveMeetingProjectAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  const projectId = String(formData.get("projectId") ?? "") || null;

  const meeting = await db.meeting.findUnique({
    where: { id },
    select: {
      userId: true,
      status: true,
      projectId: true,
      timeEntry: { select: { id: true, date: true, billable: true } },
    },
  });
  if (!meeting) return { error: "That meeting no longer exists." };
  if (meeting.userId !== user.id && !isAdmin(user)) {
    return { error: "Only its owner or an admin can change this meeting." };
  }
  if (meeting.status !== "ACCEPTED") {
    return { error: "Only a logged call is filed to a project. Log it first." };
  }
  if (projectId === meeting.projectId) return { ok: true };
  if (projectId) {
    const exists = await db.project.findUnique({ where: { id: projectId }, select: { id: true } });
    if (!exists) return { error: "That project isn't there any more. Pick it again." };
  }

  const entry = meeting.timeEntry;
  if (entry) {
    if (!projectId) {
      return {
        error: "This call has time on the timesheet, so it needs a project. Mark it not billable to take it off.",
      };
    }
    try {
      await assertUnlocked(entry.date);
    } catch (e) {
      return { error: e instanceof Error ? e.message : "That month is closed." };
    }
  }

  const rates = entry && projectId
    ? await resolveRates(meeting.userId, projectId, entry.billable)
    : null;

  await db.$transaction(async (tx) => {
    await tx.meeting.update({ where: { id }, data: { projectId, taskId: null } });
    if (entry && projectId && rates) {
      await tx.timeEntry.update({
        where: { id: entry.id },
        data: { projectId, taskId: null, ...rates },
      });
    }
  });
  refresh();
  return { ok: true, message: projectId ? "Moved." : "Taken off the project." };
}

// --------------------------------------------------------- client domains

const DOMAIN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/**
 * Whatever people actually paste, reduced to bare domains: "@acme.com",
 * "www.acme.com", "someone@acme.com", a comma-separated list.
 */
function parseDomains(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[\s,;]+/)
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean)
        .map((d) => d.replace(/^https?:\/\//, "").split("/")[0])
        .map((d) => (d.includes("@") ? d.slice(d.lastIndexOf("@") + 1) : d))
        .map((d) => d.replace(/^www\./, "")),
    ),
  ];
}

/** Attach one or more email domains to a client. */
export async function addClientDomainsAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const clientId = String(formData.get("clientId") ?? "");
  const raw = String(formData.get("domains") ?? "");
  if (!clientId) return { error: "No client given." };

  const wanted = parseDomains(raw);

  if (wanted.length === 0) return { error: "Enter a domain, e.g. acme.com." };

  const bad = wanted.filter((d) => !DOMAIN.test(d));
  if (bad.length > 0) {
    return { error: `${bad.join(", ")} ${bad.length === 1 ? "isn't" : "aren't"} a domain.` };
  }

  const taken = await domainsTakenElsewhere(wanted, clientId);
  if (taken) return { error: taken };

  await attachDomains(clientId, wanted);
  return { ok: true };
}

/**
 * A domain can only mean one client, so say who has it rather than failing
 * on a unique constraint. Null when every domain is free (or already this
 * client's).
 */
async function domainsTakenElsewhere(
  wanted: string[],
  clientId: string | null,
): Promise<string | null> {
  const taken = await db.clientDomain.findMany({
    where: { domain: { in: wanted }, ...(clientId ? { NOT: { clientId } } : {}) },
    select: { domain: true, client: { select: { name: true } } },
  });
  if (taken.length === 0) return null;
  const list = taken.map((t) => `${t.domain} (${t.client.name})`).join(", ");
  return `Already used by another account: ${list}.`;
}

async function attachDomains(clientId: string, wanted: string[]): Promise<void> {
  await db.clientDomain.createMany({
    data: wanted.map((domain) => ({ clientId, domain })),
    skipDuplicates: true,
  });

  // Attached to a client, it can't also be on the "stop asking" list: that
  // list only quietens the hint, but leaving both would be a contradiction
  // somebody has to puzzle over on the Clients page.
  await db.ignoredDomain.deleteMany({ where: { domain: { in: wanted } } });

  // It is now a client's domain, so it is no longer unmapped. Without this
  // the "meetings we skipped" panel keeps naming it until the next nightly
  // sync, which reads as the fix not having worked.
  await forgetUnmapped(wanted);

  revalidatePath("/clients", "layout");
  revalidatePath("/crm", "layout");
  revalidatePath("/meetings", "layout");
}

/**
 * Is this domain on one of this person's own calendar entries?
 *
 * The "not matched" panel on Meetings is open to everyone, scoped to their
 * own meetings - so the buttons on it are too. Without this check the action
 * would be a way for anybody to attach any domain to any account, which is
 * an admin's call on the Clients page and nobody's from a stray POST.
 */
async function domainOnOwnMeetings(userId: string, domain: string): Promise<boolean> {
  const [meeting, skipped] = await Promise.all([
    db.meeting.findFirst({
      where: { userId, externalDomains: { has: domain } },
      select: { id: true },
    }),
    db.skippedMeeting.findFirst({
      where: { userId, externalDomains: { has: domain } },
      select: { id: true },
    }),
  ]);
  return Boolean(meeting || skipped);
}

const NEW_ACCOUNT_TYPES = ["CURRENT_CUSTOMER", "PROSPECT", "PREVIOUS_CUSTOMER"] as const;

/**
 * "This is a client", from the Meetings page: put the domain on an account.
 *
 * Either an account that already exists, or a new one made on the spot -
 * because the company nobody has matched is quite often the company nobody
 * has typed into the CRM yet, and sending somebody off to make it first and
 * then come back is where this kind of fix goes to die.
 *
 * Open to everybody, for domains on their own meetings. An admin can do it
 * for any domain the panel shows them.
 */
export async function confirmMeetingDomainAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();

  const [domain] = parseDomains(String(formData.get("domain") ?? ""));
  if (!domain || !DOMAIN.test(domain)) return { error: "That isn't a domain." };

  if (!isAdmin(user) && !(await domainOnOwnMeetings(user.id, domain))) {
    return { error: `${domain} isn't on any of your meetings.` };
  }

  const clientId = String(formData.get("clientId") ?? "").trim();
  const newName = String(formData.get("newName") ?? "").trim();
  if (!clientId && !newName) return { error: "Pick an account, or name a new one." };

  const taken = await domainsTakenElsewhere([domain], clientId || null);
  if (taken) return { error: taken };

  let target: { id: string; name: string };
  // What the account already had, so the confirmation can say the new domain
  // went alongside them. "Is now X's" read as though it had replaced them.
  let already: string[] = [];
  if (clientId) {
    const client = await db.client.findUnique({
      where: { id: clientId },
      select: {
        id: true,
        name: true,
        archivedAt: true,
        website: true,
        domains: { select: { domain: true, createdAt: true } },
      },
    });
    if (!client) return { error: "That account doesn't exist any more." };
    if (client.archivedAt) {
      return { error: `${client.name} is archived, so its meetings wouldn't be matched.` };
    }
    target = client;
    const { primary, others } = primaryFirst(client.website, client.domains);
    already = primary ? [primary.domain, ...others.map((d) => d.domain)] : [];
  } else {
    // Names are unique, and "Autorabit" next to "AutoRABIT" is the duplicate
    // the unique index can't see. Point at the one that's there instead.
    const existing = await db.client.findFirst({
      where: { name: { equals: newName, mode: "insensitive" } },
      select: { name: true, archivedAt: true },
    });
    if (existing) {
      return {
        error: existing.archivedAt
          ? `${existing.name} already exists, but is archived.`
          : `${existing.name} already exists - pick it from the list.`,
      };
    }
    const typeRaw = String(formData.get("accountType") ?? "");
    const accountType = (NEW_ACCOUNT_TYPES as readonly string[]).includes(typeRaw)
      ? (typeRaw as (typeof NEW_ACCOUNT_TYPES)[number])
      : "CURRENT_CUSTOMER";
    target = await db.client.create({
      data: {
        name: newName,
        accountType,
        website: domain,
        createdById: user.id,
        firstSeenAt: new Date(),
      },
      select: { id: true, name: true },
    });
  }

  await attachDomains(target.id, [domain]);
  return {
    ok: true,
    message: `${addedMessage(domain, target.name, already, !clientId)} Press Sync my calendar to match the meetings.`,
  };
}

/**
 * "Not a client", from the Meetings page. The same rule as above: anybody,
 * for a domain on their own meetings.
 */
export async function dismissMeetingDomainAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();

  const [domain] = parseDomains(String(formData.get("domain") ?? ""));
  if (!domain || !DOMAIN.test(domain)) return { error: "That isn't a domain." };

  if (!isAdmin(user) && !(await domainOnOwnMeetings(user.id, domain))) {
    return { error: `${domain} isn't on any of your meetings.` };
  }

  return ignoreDomains([domain], `Marked not a client by ${user.name}`);
}

export async function removeClientDomainAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  await db.clientDomain.delete({ where: { id } }).catch(() => {});
  revalidatePath("/clients", "layout");
}

/**
 * Domains belonging to a partner.
 *
 * Deliberately allowed to overlap with a client's: Skaled is both the partner
 * work comes through and a customer in its own right, and the matcher wants to
 * know both facts.
 */
export async function addPartnerDomainsAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const partnerId = String(formData.get("partnerId") ?? "");
  const wanted = parseDomains(String(formData.get("domains") ?? ""));
  if (!partnerId) return { error: "No partner given." };
  if (wanted.length === 0) return { error: "Enter a domain, e.g. outreach.io." };

  const bad = wanted.filter((d) => !DOMAIN.test(d));
  if (bad.length > 0) {
    return { error: `${bad.join(", ")} ${bad.length === 1 ? "isn't" : "aren't"} a domain.` };
  }

  const taken = await db.partnerDomain.findMany({
    where: { domain: { in: wanted }, NOT: { partnerId } },
    select: { domain: true, partner: { select: { name: true } } },
  });
  if (taken.length > 0) {
    const list = taken.map((t) => `${t.domain} (${t.partner.name})`).join(", ");
    return { error: `Already used by another partner: ${list}.` };
  }

  await db.partnerDomain.createMany({
    data: wanted.map((domain) => ({ partnerId, domain })),
    skipDuplicates: true,
  });

  revalidatePath("/clients", "layout");
  return { ok: true };
}

export async function removePartnerDomainAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  await db.partnerDomain.delete({ where: { id } }).catch(() => {});
  revalidatePath("/clients", "layout");
}

// -------------------------------------------------------- ignored domains

/**
 * Domains to stop being reminded about.
 *
 * Meetings without a client in the room are never stored, so this doesn't
 * gate anything. What it does is keep a domain out of the "you could map
 * this" hint after the sync - the difference between a hint that names three
 * real prospects and one that names the same four dead ends every morning.
 */
export async function addIgnoredDomainsAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const wanted = parseDomains(String(formData.get("domains") ?? ""));
  const note = String(formData.get("note") ?? "").trim() || null;
  if (wanted.length === 0) return { error: "Enter a domain, e.g. recruiters.com." };

  const bad = wanted.filter((d) => !DOMAIN.test(d));
  if (bad.length > 0) {
    return { error: `${bad.join(", ")} ${bad.length === 1 ? "isn't" : "aren't"} a domain.` };
  }

  return ignoreDomains(wanted, note);
}

async function ignoreDomains(wanted: string[], note: string | null): Promise<ActionState> {
  // Ignoring a domain that identifies a client would quietly stop that
  // client's meetings appearing at all, which is a very confusing bug to
  // chase. Refuse rather than let it happen.
  const clash = await db.clientDomain.findMany({
    where: { domain: { in: wanted } },
    select: { domain: true, client: { select: { name: true } } },
  });
  if (clash.length > 0) {
    const list = clash.map((c) => `${c.domain} (${c.client.name})`).join(", ");
    return { error: `${list} identifies a client, so it's never in the hint anyway.` };
  }

  await db.ignoredDomain.createMany({
    data: wanted.map((domain) => ({ domain, note })),
    skipDuplicates: true,
  });

  await forgetUnmapped(wanted);

  revalidatePath("/clients", "layout");
  revalidatePath("/meetings", "layout");
  return { ok: true };
}

export async function removeIgnoredDomainAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  await db.ignoredDomain.delete({ where: { id } }).catch(() => {});
  revalidatePath("/clients", "layout");
}

// ------------------------------------------------------------------ status

export interface GoogleStatus {
  configured: boolean;
  clientEmail: string | null;
  timezone: string;
  domains: number;
  clientsWithoutDomains: string[];
}

export async function googleStatus(): Promise<GoogleStatus> {
  // Every export of a "use server" file is a POST endpoint the moment it
  // ships, whether or not anything calls it - and the id needed to reach one
  // is in the client bundle. This returns client names and the service
  // account address, so it is an admin's to read, not the internet's.
  await requireAdmin();

  const [domains, clients, timezone] = await Promise.all([
    db.clientDomain.count(),
    db.client.findMany({
      where: {
        archivedAt: null,
        domains: { none: {} },
        projects: { some: { status: { in: ["ACTIVE", "ON_HOLD"] } } },
      },
      select: { name: true },
      orderBy: { name: "asc" },
    }),
    orgTimezone(),
  ]);

  return {
    configured: googleConfigured(),
    clientEmail: process.env.GOOGLE_CLIENT_EMAIL ?? null,
    timezone,
    domains,
    clientsWithoutDomains: clients.map((c) => c.name),
  };
}
