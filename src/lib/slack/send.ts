import "server-only";
import { recentClientMeetingsWhere } from "@/lib/meetings/waiting";
import { db } from "@/lib/db";
import { addDays, today, weekStart } from "@/lib/dates";
import { postMessage, slackConfigured } from "@/lib/slack/client";
import {
  buildDailyDigest,
  buildWeeklyNudge,
  type DigestProject,
  type DigestTask,
} from "@/lib/slack/digest";
import { gapLabel, gapOf, weekEndingThursday } from "@/lib/rocketlane";

/** Where links in Slack messages point. Railway sets the domain for us. */
import { appUrl } from "@/lib/app-url";
import { DUE_TASK_PROJECT } from "@/lib/task-lists";
export { appUrl };

export interface DigestOutcome {
  sent: number;
  skipped: number;
  failed: { name: string; error: string }[];
  /** People with no Slack id yet — the actionable half of "nothing happened". */
  unlinked: string[];
  /** People who turned the digest off on their own profile. Not a problem. */
  optedOut: number;
}

const firstNameOf = (name: string) => name.trim().split(/\s+/)[0] || name;

/**
 * The last working day before `d` — Friday when `d` is a Monday. Asking someone
 * on Monday why they logged nothing "yesterday" is asking about their Sunday.
 */
const longWeekday = (d: Date) =>
  d.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long" });

function lastWorkingDay(d: Date): Date {
  let back = addDays(d, -1);
  while (back.getUTCDay() === 0 || back.getUTCDay() === 6) back = addDays(back, -1);
  return back;
}

/**
 * The daily 5am brief: what's due, what's overdue, and whether yesterday's
 * time got logged. One message, every working morning.
 */
export async function sendDailyDigests(): Promise<DigestOutcome> {
  const now = today();
  const weekAhead = now.getUTCDay() === 1; // Monday widens to the whole week
  const weekFrom = weekStart(now);
  const weekEnd = addDays(weekFrom, 6);
  const previous = lastWorkingDay(now);

  const people = await db.user.findMany({
    where: { isActive: true },
    select: {
      id: true,
      name: true,
      slackUserId: true,
      dailyDigest: true,
      meetingNudges: true,
    },
    orderBy: { name: "asc" },
  });
  const ids = people.map((p) => p.id);

  const [tasks, owned, entries, meetings] = await Promise.all([
    db.task.findMany({
      where: {
        status: { not: "DONE" },
        assigneeId: { in: ids },
        dueDate: { not: null, lte: weekEnd },
        project: DUE_TASK_PROJECT,
      },
      select: {
        name: true,
        dueDate: true,
        assigneeId: true,
        project: { select: { name: true } },
      },
      orderBy: { dueDate: "asc" },
    }),
    db.project.findMany({
      where: { status: { in: ["ACTIVE", "ON_HOLD"] }, ownerId: { in: ids } },
      select: {
        name: true,
        ownerId: true,
        statusUpdates: {
          orderBy: [{ date: "desc" }, { createdAt: "desc" }],
          take: 1,
          select: { health: true },
        },
        _count: { select: { tasks: { where: { status: { not: "DONE" } } } } },
      },
    }),
    db.timeEntry.findMany({
      where: { userId: { in: ids }, date: { gte: weekFrom, lte: weekEnd } },
      select: { userId: true, minutes: true, date: true },
    }),
    // The same meetings My Work lists: client calls from the last fortnight
    // that have happened (nobody can book this afternoon's call at five in
    // the morning). Counting every waiting meeting ever gave a number in the
    // hundreds that told nobody anything.
    db.meeting.groupBy({
      by: ["userId"],
      where: { userId: { in: ids }, ...recentClientMeetingsWhere() },
      _count: true,
    }),
  ]);

  const waitingByUser = new Map(meetings.map((m) => [m.userId, m._count]));

  const outcome: DigestOutcome = {
    sent: 0,
    skipped: 0,
    failed: [],
    unlinked: [],
    optedOut: 0,
  };

  for (const person of people) {
    // Turned off on their own profile. Checked before any of the work below,
    // because the cheapest way to honour a preference is to not go looking
    // for reasons to override it.
    if (!person.dailyDigest) {
      outcome.optedOut += 1;
      continue;
    }

    const mine = tasks.filter((t) => t.assigneeId === person.id);
    const overdue: DigestTask[] = [];
    const dueToday: DigestTask[] = [];
    const dueLater: DigestTask[] = [];

    for (const t of mine) {
      const row: DigestTask = {
        name: t.name,
        projectName: t.project.name,
        dueDate: t.dueDate,
        overdue: Boolean(t.dueDate && t.dueDate < now),
      };
      if (row.overdue) overdue.push(row);
      else if (t.dueDate && t.dueDate.getTime() === now.getTime()) dueToday.push(row);
      else dueLater.push(row);
    }

    const attention: DigestProject[] = owned
      .filter((p) => {
        if (p.ownerId !== person.id) return false;
        const health = p.statusUpdates[0]?.health;
        return health === "AT_RISK" || health === "OFF_TRACK";
      })
      .map((p) => ({
        name: p.name,
        health: p.statusUpdates[0]?.health ?? null,
        openTasks: p._count.tasks,
      }));

    const theirs = entries.filter((e) => e.userId === person.id);
    const lastWorkedMinutes = theirs
      .filter((e) => e.date.getTime() === previous.getTime())
      .reduce((sum, e) => sum + e.minutes, 0);
    const weekMinutes = theirs.reduce((sum, e) => sum + e.minutes, 0);

    // Quiet when there's genuinely nothing: no work due, nothing overdue, no
    // project of theirs in trouble, and their time is already up to date. A
    // 5am message that says "all clear" every day gets muted within a week.
    const meetingsWaiting = person.meetingNudges
      ? (waitingByUser.get(person.id) ?? 0)
      : 0;

    const nothingDue =
      overdue.length === 0 &&
      dueToday.length === 0 &&
      (!weekAhead || dueLater.length === 0);
    if (
      nothingDue &&
      attention.length === 0 &&
      lastWorkedMinutes > 0 &&
      meetingsWaiting === 0
    ) {
      outcome.skipped += 1;
      continue;
    }

    if (!person.slackUserId) {
      outcome.unlinked.push(person.name);
      continue;
    }

    const msg = buildDailyDigest({
      firstName: firstNameOf(person.name),
      weekAhead,
      overdue,
      dueToday,
      dueLater,
      ownedNeedingAttention: attention,
      lastWorkedMinutes,
      lastWorkedLabel: longWeekday(previous),
      weekMinutes,
      meetingsWaiting,
      appUrl: appUrl(),
    });

    const r = await postMessage(person.slackUserId, msg.text, msg.blocks);
    if (r.ok) outcome.sent += 1;
    else outcome.failed.push({ name: person.name, error: r.error ?? "unknown" });
  }

  return outcome;
}

/** Fire-and-forget: a Slack outage must never fail the action that triggered it. */
export async function tryPost(channel: string | null, text: string, blocks?: unknown[]) {
  if (!channel || !slackConfigured()) return;
  try {
    await postMessage(channel, text, blocks);
  } catch {
    // Deliberately swallowed. The status update is already saved.
  }
}

export interface NudgeOutcome {
  sent: number;
  /** Owners who had nothing outstanding. */
  clear: number;
  projectsFlagged: number;
  unlinked: string[];
  failed: { name: string; error: string }[];
}

/**
 * Thursday morning: tell each owner which of their projects nobody wrote up.
 *
 * Only the owner is messaged, and only about their own projects. A weekly
 * update is one named person's job; a channel-wide list of everything
 * outstanding is a list nobody owns.
 */
export async function sendWeeklyNudges(): Promise<NudgeOutcome> {
  const week = weekEndingThursday(new Date());

  const projects = await db.project.findMany({
    where: { status: { in: ["ACTIVE", "ON_HOLD"] }, ownerId: { not: null } },
    select: {
      id: true,
      name: true,
      ownerId: true,
      owner: { select: { name: true, slackUserId: true, isActive: true } },
      statusUpdates: {
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        take: 1,
        select: { date: true },
      },
    },
    orderBy: { name: "asc" },
  });

  const outcome: NudgeOutcome = {
    sent: 0,
    clear: 0,
    projectsFlagged: 0,
    unlinked: [],
    failed: [],
  };

  const byOwner = new Map<
    string,
    { name: string; slackUserId: string | null; rows: { id: string; name: string; gapLabel: string }[] }
  >();

  for (const p of projects) {
    if (!p.ownerId || !p.owner?.isActive) continue;
    const bucket = byOwner.get(p.ownerId) ?? {
      name: p.owner.name,
      slackUserId: p.owner.slackUserId,
      rows: [],
    };
    const gap = gapOf(p.statusUpdates[0]?.date ?? null, week);
    if (gap.missing) {
      bucket.rows.push({ id: p.id, name: p.name, gapLabel: gapLabel(gap) });
    }
    byOwner.set(p.ownerId, bucket);
  }

  for (const owner of byOwner.values()) {
    if (owner.rows.length === 0) {
      outcome.clear += 1;
      continue;
    }
    outcome.projectsFlagged += owner.rows.length;

    // Nothing to send to. Counted and named rather than silently dropped -
    // an owner who never linked Slack is the one who never gets nudged, and
    // that is exactly the person whose updates go missing.
    if (!owner.slackUserId) {
      outcome.unlinked.push(owner.name);
      continue;
    }

    const msg = buildWeeklyNudge({
      name: owner.name,
      projects: owner.rows,
      url: appUrl(),
    });
    const r = await postMessage(owner.slackUserId, msg.text, msg.blocks);
    if (r.ok) outcome.sent += 1;
    else outcome.failed.push({ name: owner.name, error: r.error ?? "unknown" });
  }

  return outcome;
}
