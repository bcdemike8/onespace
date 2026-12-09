import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  DAY_MS,
  addDays,
  dayInZone,
  dayStart,
  formatMedium,
  formatWeekday,
  formatShort,
  relativeDueLabel,
  timeInZone,
  toISODate,
  today,
  weekEnd,
  weekStart,
} from "@/lib/dates";
import { formatHours, formatMoney, pct, durationInputValue } from "@/lib/format";
import { getLockState } from "@/lib/lock";
import { isLocked } from "@/lib/periods";
import {
  PageHeader,
  ProgressBar,
  ProjectStatusChip,
  Stat,
} from "@/components/ui";
import { LogTimeForm, type LoggableProject } from "@/components/LogTimeForm";
import { TaskListItem, type TaskListItemData } from "@/components/TaskListItem";
import { CappedList } from "@/components/CappedList";
import { deleteTimeEntryAction } from "@/app/actions/time";
import { queueSince } from "@/lib/recency";
import { groupQueue, withoutDecided, type QueueRecord } from "@/lib/commitments/queue";
import { DUE_TASK_PROJECT } from "@/lib/task-lists";
import { statusCounts } from "@/lib/project-counts";
import { orgTimezone } from "@/lib/google/sync";
import { googleConfigured } from "@/lib/google/auth";
import { mailIsStale } from "@/lib/google/mail-sync";
import { MailAutoRefresh } from "@/components/MailAutoRefresh";
import { daysSinceUpdate, myWorkAlert, updateDue } from "@/lib/update-due";
import { StatusCell } from "./projects/StatusCell";
import { DayQueue } from "./DayQueue";
import { AwaitingReply, type AwaitingThread } from "./AwaitingReply";
import { MeetingsToLog, type MeetingToLog } from "./MeetingsToLog";
import { projectOptionSelect, toProjectOption } from "./meetings/project-options";
import { OverdueStat, type OverdueProject } from "./OverdueStat";
import { recentClientMeetingsWhere } from "@/lib/meetings/waiting";

export const dynamic = "force-dynamic";

/**
 * The horizons a consultant actually plans in: today, the next few days, the
 * rest of the week, and a look at the week after.
 *
 * Rolling windows rather than calendar weeks. "The next seven days" is what
 * somebody means on a Thursday; "the rest of this week" on a Thursday is a
 * day and a half and hides everything that matters. Overdue rides with today
 * because that is when it needs doing.
 *
 * "After that" stops at two weeks out. Anything further is planning, not
 * this week's work - it lives on the project, and is only counted here.
 */
function bucketTasks(
  tasks: TaskListItemData[],
  counts: { due: number; undated: number; beyond: number },
  now = today(),
) {
  const inThree = addDays(now, 3);
  const inSeven = addDays(now, 7);
  const horizon = taskHorizon(now);

  const todayOrLate: TaskListItemData[] = [];
  const soon: TaskListItemData[] = [];
  const thisWeek: TaskListItemData[] = [];
  const later: TaskListItemData[] = [];
  const undated: TaskListItemData[] = [];

  for (const task of tasks) {
    if (!task.dueDate) undated.push(task);
    else if (task.dueDate <= now) todayOrLate.push(task);
    else if (task.dueDate <= inThree) soon.push(task);
    else if (task.dueDate <= inSeven) thisWeek.push(task);
    else if (task.dueDate <= horizon) later.push(task);
  }

  const groups = [
    {
      title: "Today",
      tasks: todayOrLate,
      total: Math.max(counts.due, todayOrLate.length),
      tone: "warn" as const,
      hint: null,
    },
    { title: "Next three days", tasks: soon, total: soon.length, tone: "default" as const, hint: null },
    { title: "Rest of the week", tasks: thisWeek, total: thisWeek.length, tone: "default" as const, hint: null },
    {
      title: "After that",
      tasks: later,
      total: later.length,
      tone: "default" as const,
      hint: `${formatShort(addDays(inSeven, 1))} – ${formatShort(horizon)}`,
    },
    {
      title: "No date on them",
      tasks: undated,
      total: Math.max(counts.undated, undated.length),
      tone: "default" as const,
      hint: null,
    },
  ];
  // Every horizon shows, empty or not, for everyone: an empty "Next three
  // days" is worth seeing, and a section that comes and goes reads as broken.

  return { groups, beyond: counts.beyond, horizon };
}

/** "After that" stops two weeks out; see bucketTasks. */
const taskHorizon = (now: Date) => addDays(now, 14);

/** How many of the Today / undated rows are drawn; the counts stay true. */
const ROW_CAP = 200;

/**
 * The person's open tasks, fetched per horizon.
 *
 * One query used to take the first 200 by due date. Somebody with 200 or more
 * overdue tasks then got only overdue tasks back: every later section read
 * "Nothing here" and every count stopped at 200. Each horizon now has its own
 * query, so a long overdue backlog can't crowd out next week, and the counts
 * come from the database rather than from whatever was loaded.
 */
async function loadMyTasks(userId: string, now: Date) {
  // Only Active projects. Putting a project on hold, completing or archiving
  // it leaves its open tasks open, on purpose: make it Active again and they
  // are all still there. Until then they are not due and not overdue for
  // anyone, so they stay out of Today, the counts and the Overdue card, as
  // they do in the Slack digest and /today. See lib/task-lists.
  const mine: Prisma.TaskWhereInput = {
    assigneeId: userId,
    status: { not: "DONE" },
    project: DUE_TASK_PROJECT,
  };
  const horizon = taskHorizon(now);
  const select = {
    id: true,
    name: true,
    status: true,
    dueDate: true,
    estimatedHours: true,
    project: {
      select: { id: true, name: true, client: { select: { name: true } } },
    },
    // Marking a task done closes its open subtasks too, so the button
    // needs to know how many there are to say so before it does.
    _count: { select: { subtasks: { where: { status: { not: "DONE" as const } } } } },
  } satisfies Prisma.TaskSelect;
  const orderBy: Prisma.TaskOrderByWithRelationInput[] = [
    { dueDate: "asc" },
    { orderIndex: "asc" },
  ];

  const [due, upcoming, undated, total, dueCount, undatedCount, beyond, overdue] =
    await Promise.all([
      db.task.findMany({
        where: { ...mine, dueDate: { lte: now } },
        select,
        orderBy,
        take: ROW_CAP,
      }),
      // Two weeks of work; bounded by the dates, the take is only a backstop.
      db.task.findMany({
        where: { ...mine, dueDate: { gt: now, lte: horizon } },
        select,
        orderBy,
        take: 1000,
      }),
      db.task.findMany({
        where: { ...mine, dueDate: null },
        select,
        orderBy: [{ orderIndex: "asc" }],
        take: ROW_CAP,
      }),
      db.task.count({ where: mine }),
      db.task.count({ where: { ...mine, dueDate: { lte: now } } }),
      db.task.count({ where: { ...mine, dueDate: null } }),
      db.task.count({ where: { ...mine, dueDate: { gt: horizon } } }),
      // Every overdue task, small, for the Overdue card's by-project breakdown.
      db.task.findMany({
        where: { ...mine, dueDate: { lt: now } },
        select: {
          id: true,
          name: true,
          dueDate: true,
          project: {
            select: { id: true, name: true, client: { select: { name: true } } },
          },
        },
      }),
    ]);

  return {
    rows: [...due, ...upcoming, ...undated],
    counts: { total, due: dueCount, undated: undatedCount, beyond },
    overdue,
  };
}

export default async function MyWorkPage() {
  const user = await requireUser();
  const now = today();
  const lockState = await getLockState();
  // How far back "You said you'd do this" reaches: a fortnight, and never
  // before the clean start on 16 November. See lib/commitments/queue.
  const said = await queueSince();
  const weekFrom = weekStart(now);
  const weekTo = weekEnd(now);

  // Started first so it runs alongside everything below.
  const myTasks = loadMyTasks(user.id, now);
  const mailStaleCheck = googleConfigured() ? mailIsStale(user.id) : Promise.resolve(false);

  const [
    weekEntries,
    todayEntries,
    recentEntries,
    projects,
    timer,
    ownedProjects,
    pendingCommitments,
    awaitingReply,
    meetingsToLog,
    decidedCommitments,
  ] = await Promise.all([
      db.timeEntry.aggregate({
        where: { userId: user.id, date: { gte: weekFrom, lte: weekTo } },
        _sum: { minutes: true },
      }),
      db.timeEntry.aggregate({
        where: { userId: user.id, date: now },
        _sum: { minutes: true },
      }),
      db.timeEntry.findMany({
        where: { userId: user.id, date: { gte: addDays(now, -13) } },
        select: {
          id: true,
          date: true,
          minutes: true,
          notes: true,
          billable: true,
          billRateCents: true,
          task: { select: { name: true } },
          project: { select: { id: true, name: true } },
        },
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        take: 12,
      }),
      db.project.findMany({
        where: { status: { in: ["ACTIVE", "ON_HOLD"] } },
        // The meeting log form's shape - tasks with their section and parent -
        // so "Meetings to log" can group them the way the Meetings tab does.
        select: projectOptionSelect,
        orderBy: { name: "asc" },
      }),
      db.runningTimer.findUnique({ where: { userId: user.id } }),
      // What this person is accountable for, as distinct from what's on their
      // own plate — a lead often owns work other people are doing.
      db.project.findMany({
        where: { ownerId: user.id, status: { in: ["ACTIVE", "ON_HOLD"] } },
        select: {
          id: true,
          name: true,
          status: true,
          dueDate: true,
          budgetHours: true,
          createdAt: true,
          client: { select: { name: true } },
          _count: { select: { tasks: true } },
          // The latest status update, for the weekly-update alert.
          statusUpdates: {
            orderBy: [{ date: "desc" }, { createdAt: "desc" }],
            take: 1,
            select: { health: true, note: true, date: true },
          },
        },
        orderBy: [{ dueDate: "asc" }, { name: "asc" }],
      }),
      // What this person undertook, on any call or in any recap, and hasn't
      // said yes or no to yet. Theirs only because they're its recorded
      // owner - whoever hosted the call or whose mailbox it was in. An item
      // whose owner couldn't be established is on nobody's list: it stays
      // on the call's own page, for whoever reads it to decide.
      //
      // Filtered on when it was SAID, not on when the row was written. Those
      // are the same thing day to day and wildly different after a re-read,
      // which creates today's rows for calls weeks old.
      db.commitment.findMany({
        where: {
          status: "PENDING",
          AND: [
            {
              OR: [
                { meeting: { startsAt: { gte: said } } },
                { mailMessage: { sentAt: { gte: said } } },
              ],
            },
            { ownerId: user.id },
          ],
        },
        orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }],
        // A safety ceiling, not a page size: two weeks of one person's
        // commitments is a few dozen at most, and every one is shown.
        take: 500,
        select: {
          id: true,
          text: true,
          suggestedTask: true,
          detail: true,
          speaker: true,
          source: true,
          dueDate: true,
          dueStated: true,
          meeting: {
            select: {
              id: true,
              title: true,
              startsAt: true,
              projectId: true,
              suggestedProjectId: true,
            },
          },
          mailMessage: {
            select: {
              sentAt: true,
              thread: { select: { id: true, subject: true, projectId: true } },
            },
          },
        },
      }),
      // Threads whose last word is the client's. The clearest kind of
      // overdue there is: somebody is waiting.
      db.mailThread.findMany({
        where: { userId: user.id, status: "OPEN", awaitingUs: true },
        orderBy: { lastMessageAt: "asc" },
        // Five in view, the rest scroll; all of them load so "Clear all"
        // reaches the whole list and not just the first screenful.
        take: 50,
        select: {
          id: true,
          subject: true,
          lastFromName: true,
          lastFrom: true,
          lastMessageAt: true,
          client: { select: { name: true } },
          project: { select: { name: true } },
          // The client's newest message, so it can be read without opening
          // the thread.
          messages: {
            where: { fromUs: false },
            orderBy: { sentAt: "desc" },
            take: 1,
            select: {
              fromName: true,
              fromEmail: true,
              toEmails: true,
              ccEmails: true,
              sentAt: true,
              body: true,
            },
          },
        },
      }),
      // Client meetings from the last fortnight that haven't been turned into
      // time yet, listed so each can be logged or set aside from here. Not
      // every waiting meeting: the whole backlog, months of internal calls
      // included, ran into the hundreds and nobody acted on it. Older and
      // internal ones still wait on the Meetings tab.
      db.meeting.findMany({
        where: { userId: user.id, ...recentClientMeetingsWhere() },
        orderBy: { startsAt: "desc" },
        take: 50,
        select: {
          id: true,
          title: true,
          startsAt: true,
          minutes: true,
          actualMinutes: true,
          noClient: true,
          suggestedProjectId: true,
          taskId: true,
          project: { select: { name: true } },
        },
      }),
      // What this person already added or dismissed lately, so the same
      // promise arriving again from another call or recap isn't offered twice.
      db.commitment.findMany({
        where: {
          ownerId: user.id,
          status: { in: ["ACCEPTED", "DISMISSED"] },
          createdAt: { gte: addDays(now, -30) },
        },
        select: {
          suggestedTask: true,
          text: true,
          meeting: { select: { projectId: true, suggestedProjectId: true } },
          mailMessage: { select: { thread: { select: { projectId: true } } } },
        },
        take: 500,
      }),
    ]);

  const zone = await orgTimezone();
  const projectNames = new Map(projects.map((p) => [p.id, p.name]));
  const meetingRows: MeetingToLog[] = meetingsToLog.map((m) => ({
    id: m.id,
    title: m.title,
    whenLabel: `${formatMedium(dayInZone(m.startsAt, zone))} · ${timeInZone(m.startsAt, zone)}`,
    minutes: m.actualMinutes ?? m.minutes,
    durationValue: durationInputValue(m.actualMinutes ?? m.minutes),
    projectId: m.suggestedProjectId,
    taskId: m.taskId,
    noClient: m.noClient,
    projectName:
      m.project?.name ??
      (m.suggestedProjectId ? (projectNames.get(m.suggestedProjectId) ?? null) : null),
  }));
  const meetingProjects = projects.map(toProjectOption);
  const awaitingThreads: AwaitingThread[] = awaitingReply.map((thread) => {
    const last = thread.messages[0];
    return {
      id: thread.id,
      subject: thread.subject,
      from: thread.lastFromName || thread.lastFrom,
      clientName: thread.client?.name ?? null,
      projectName: thread.project?.name ?? null,
      waitingDays: Math.floor(
        (now.getTime() - dayStart(thread.lastMessageAt).getTime()) / DAY_MS,
      ),
      preview: last
        ? {
            fromName: last.fromName,
            fromEmail: last.fromEmail,
            to: last.toEmails,
            cc: last.ccEmails,
            sentLabel: `${formatMedium(last.sentAt)} · ${timeInZone(last.sentAt, zone)}`,
            body: last.body,
          }
        : null,
    };
  });

  // Weekly status updates are due by end of day Monday (see lib/update-due).
  // A project is flagged Friday to Monday if nothing has been posted since
  // Tuesday, or any day if last Monday's update was missed.
  // Judged against the org's calendar, so Monday evening in Chicago is still
  // Monday.
  const orgToday = today(zone);
  const ownedDue = new Map(
    ownedProjects.map((p) => [
      p.id,
      updateDue({
        today: orgToday,
        lastUpdate: p.statusUpdates[0]?.date ?? null,
        projectCreated: p.createdAt,
        active: p.status === "ACTIVE",
      }),
    ]),
  );
  const ownedAlert = new Map(
    [...ownedDue].map(([id, due]) => [id, myWorkAlert(due, orgToday)]),
  );
  const flagged = [...ownedAlert.values()].filter(Boolean);
  const flaggedOverdue = flagged.filter((a) => a!.tone === "bad").length;

  const ownedIds = ownedProjects.map((p) => p.id);
  const [ownedMinutes, ownedOpen] = await Promise.all([
    db.timeEntry.groupBy({
      by: ["projectId"],
      where: { projectId: { in: ownedIds } },
      _sum: { minutes: true },
    }),
    db.task.groupBy({
      by: ["projectId"],
      where: { projectId: { in: ownedIds }, status: { not: "DONE" } },
      _count: { _all: true },
    }),
  ]);
  const ownedMinutesBy = new Map(
    ownedMinutes.map((r) => [r.projectId, r._sum.minutes ?? 0]),
  );
  const ownedOpenBy = new Map(ownedOpen.map((r) => [r.projectId, r._count._all]));

  const { rows: openTasks, counts: taskCounts, overdue: overdueTasks } = await myTasks;
  const mailStale = await mailStaleCheck;

  const loggedByTask = await db.timeEntry.groupBy({
    by: ["taskId"],
    where: { taskId: { in: openTasks.map((t) => t.id) } },
    _sum: { minutes: true },
  });
  const minutesByTask = new Map(
    loggedByTask.map((r) => [r.taskId, r._sum.minutes ?? 0]),
  );

  const tasks: TaskListItemData[] = openTasks.map((t) => ({
    id: t.id,
    name: t.name,
    status: t.status,
    dueDate: t.dueDate,
    estimatedHours: t.estimatedHours,
    loggedMinutes: minutesByTask.get(t.id) ?? 0,
    projectId: t.project.id,
    projectName: t.project.name,
    clientName: t.project.client?.name ?? null,
    assigneeName: null,
    openSubtasks: t._count.subtasks,
  }));

  const queueRecords: QueueRecord[] = pendingCommitments.flatMap((c) => {
    const meeting = c.meeting;
    const mail = c.mailMessage;
    if (!meeting && !mail) return [];
    const saidAt = meeting ? meeting.startsAt : mail!.sentAt;
    return [
      {
        id: c.id,
        title: c.suggestedTask,
        quote: c.text,
        detail: c.detail,
        source: c.source,
        // A date only if one was actually given. Older items carry a
        // calculated three-working-day date; it isn't shown as if promised.
        dueDate: c.dueStated ? c.dueDate : null,
        dueStated: c.dueStated,
        saidAt,
        originKey: meeting ? `m:${meeting.id}` : `t:${mail!.thread.id}`,
        originLabel: meeting
          ? `${meeting.title} · ${formatMedium(dayStart(meeting.startsAt))}`
          : `${mail!.thread.subject} · ${formatMedium(dayStart(mail!.sentAt))}`,
        originHref: meeting ? `/meetings/${meeting.id}` : `/inbox/${mail!.thread.id}`,
        // Filed, or failing that what the matcher suggested - the person can
        // change it before adding, and it decides which group it sits in.
        projectId: meeting
          ? (meeting.projectId ?? meeting.suggestedProjectId)
          : mail!.thread.projectId,
      },
    ];
  });

  const decided = decidedCommitments.map((d) => ({
    title: d.suggestedTask,
    quote: d.text,
    projectId:
      d.meeting?.projectId ??
      d.meeting?.suggestedProjectId ??
      d.mailMessage?.thread.projectId ??
      null,
  }));

  const queueGroups = groupQueue(
    withoutDecided(queueRecords, decided),
    new Map(
      projects.map((p) => [p.id, { name: p.name, clientName: p.client?.name ?? null }]),
    ),
  );

  const queueProjects = projects.map((p) => ({
    id: p.id,
    name: p.name,
    clientName: p.client?.name ?? null,
  }));

  const { groups, beyond, horizon } = bucketTasks(tasks, taskCounts, now);
  // The overdue card's breakdown: by project, the project with the most
  // first, and within each the longest overdue first.
  const overdueBy = new Map<string, OverdueProject>();
  for (const t of overdueTasks) {
    if (!t.dueDate) continue;
    let p = overdueBy.get(t.project.id);
    if (!p) {
      p = {
        id: t.project.id,
        name: t.project.name,
        clientName: t.project.client?.name ?? null,
        tasks: [],
      };
      overdueBy.set(t.project.id, p);
    }
    p.tasks.push({
      id: t.id,
      name: t.name,
      daysOverdue: Math.round((now.getTime() - t.dueDate.getTime()) / DAY_MS),
    });
  }
  const overdueProjects = [...overdueBy.values()]
    .map((p) => ({ ...p, tasks: p.tasks.sort((a, b) => b.daysOverdue - a.daysOverdue) }))
    .sort(
      (a, b) =>
        b.tasks.length - a.tasks.length ||
        b.tasks[0].daysOverdue - a.tasks[0].daysOverdue,
    );

  const loggableProjects: LoggableProject[] = projects.map((p) => ({
    id: p.id,
    name: p.name,
    clientName: p.client?.name ?? null,
    billingType: p.billingType,
    tasks: p.tasks,
  }));

  return (
    <div>
      <PageHeader
        title={`Hi ${user.name.split(" ")[0]}`}
        subtitle={`Week of ${formatMedium(weekFrom)} — ${taskCounts.total} open ${
          taskCounts.total === 1 ? "task" : "tasks"
        } assigned to you.`}
        actions={
          <Link href="/timesheet" className="btn-secondary">
            Open timesheet
          </Link>
        }
      />

      {/* items-start: opening the overdue card's breakdown makes that card
          taller, and the other two shouldn't stretch to match. */}
      <div className="mb-6 grid items-start gap-3 sm:grid-cols-3">
        <Stat
          label="Logged today"
          value={`${formatHours(todayEntries._sum.minutes ?? 0)}h`}
          hint={`${formatWeekday(now)}, ${formatMedium(now)}`}
        />
        <Stat
          label="Logged this week"
          value={`${formatHours(weekEntries._sum.minutes ?? 0)}h`}
          hint={`${formatMedium(weekFrom)} – ${formatMedium(weekTo)}`}
        />
        <OverdueStat projects={overdueProjects} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <DayQueue groups={queueGroups} projects={queueProjects} />

          <AwaitingReply threads={awaitingThreads} />
          {/* "Waiting on your reply" is most people's inbox, so opening My
              work reads a stale mailbox too. Silent here: it's a section,
              not the page. */}
          <MailAutoRefresh stale={mailStale} quiet />

          <MeetingsToLog meetings={meetingRows} projects={meetingProjects} />

          {ownedProjects.length > 0 ? (
            <section className="mb-6">
              <div className="mb-3 flex items-baseline justify-between">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-600">
                  Projects I own
                </h2>
                {/* How many are live and how many are paused, not just the
                    total: on-hold work is easy to forget about. */}
                <span className="text-xs text-ink-500 tnum">
                  {statusCounts(ownedProjects).join(" · ")}
                </span>
              </div>

              {flagged.length > 0 ? (
                <p
                  role="status"
                  className={`mb-3 rounded-lg border px-4 py-2.5 text-sm ${
                    flaggedOverdue > 0
                      ? "border-bad-500/30 bg-bad-50 text-bad-700"
                      : "border-warn-500/30 bg-warn-50 text-warn-700"
                  }`}
                >
                  <span className="font-medium">
                    {[
                      flaggedOverdue > 0
                        ? `${flaggedOverdue} ${flaggedOverdue === 1 ? "project" : "projects"} missed last Monday's status update`
                        : null,
                      flagged.length - flaggedOverdue > 0
                        ? `${flagged.length - flaggedOverdue} ${flagged.length - flaggedOverdue === 1 ? "project needs" : "projects need"} this week's status update`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(", and ")}
                    .
                  </span>{" "}
                  Updates are due by end of day Monday. Click a project&apos;s status to post one.
                </p>
              ) : null}

              <div className="card overflow-hidden">
                {/* Five rows, then it scrolls - the same cap as the task
                    buckets, so ten-plus projects don't push the rest of the
                    page out of reach. */}
                <CappedList visible={5} className="divide-y divide-ink-100">
                  {ownedProjects.map((project) => {
                    const minutes = ownedMinutesBy.get(project.id) ?? 0;
                    const open = ownedOpenBy.get(project.id) ?? 0;
                    const overdue =
                      project.dueDate && project.dueDate < now && open > 0;
                    const alert = ownedAlert.get(project.id) ?? null;
                    const since = daysSinceUpdate(
                      project.statusUpdates[0]?.date ?? null,
                      orgToday,
                    );
                    const latest = project.statusUpdates[0] ?? null;

                    return (
                      <li
                        key={project.id}
                        className={`flex flex-wrap items-center gap-x-4 gap-y-2 border-l-4 px-4 py-3 hover:bg-ink-50/60 ${
                          alert?.tone === "bad"
                            ? "border-l-bad-500"
                            : alert
                              ? "border-l-warn-500"
                              : "border-l-transparent"
                        }`}
                      >
                        <div className="min-w-[14rem] flex-1">
                          <Link
                            href={`/projects/${project.id}`}
                            className="text-sm font-medium text-ink-900 hover:text-brand-700"
                          >
                            {project.name}
                          </Link>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ink-500">
                            <span>{project.client?.name ?? "No client"}</span>
                            {project.dueDate ? (
                              <span
                                className={
                                  overdue ? "font-medium text-bad-700" : undefined
                                }
                              >
                                · {relativeDueLabel(project.dueDate, now)}
                              </span>
                            ) : null}
                          </div>
                        </div>

                        <div className="text-xs text-ink-600 tnum">
                          {open}/{project._count.tasks} open
                        </div>

                        <div className="w-36 shrink-0">
                          {project.budgetHours ? (
                            <ProgressBar
                              value={minutes / 60}
                              max={project.budgetHours}
                              label={`${formatHours(minutes)}h of ${project.budgetHours}h · ${pct(
                                minutes / 60,
                                project.budgetHours,
                              )}%`}
                            />
                          ) : (
                            <span className="text-xs text-ink-400 tnum">
                              {formatHours(minutes)}h logged
                            </span>
                          )}
                        </div>

                        <div className="w-48 shrink-0">
                          <StatusCell
                            projectId={project.id}
                            projectName={project.name}
                            health={latest?.health ?? null}
                            note={latest?.note ?? null}
                            today={toISODate(orgToday)}
                            subtitle={
                              alert?.label ??
                              (since === null
                                ? "No update yet"
                                : since === 0
                                  ? "Updated today"
                                  : since === 1
                                    ? "Updated yesterday"
                                    : `Updated ${since} days ago`)
                            }
                            subtitleTone={alert?.tone}
                          />
                        </div>

                        <ProjectStatusChip status={project.status} />
                      </li>
                    );
                  })}
                </CappedList>
              </div>
            </section>
          ) : null}

          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-ink-600">
            My tasks
          </h2>

          <div className="space-y-4">
            {groups.map((group) => (
              <section key={group.title} className="card overflow-hidden">
                <div className="flex items-center justify-between border-b border-ink-200 bg-ink-50 px-4 py-2">
                  <h3
                    className={`text-xs font-semibold uppercase tracking-wide ${
                      group.tone === "warn" ? "text-warn-700" : "text-ink-600"
                    }`}
                  >
                    {group.title}
                    {group.hint ? (
                      <span className="ml-2 font-normal normal-case tracking-normal text-ink-500">
                        {group.hint}
                      </span>
                    ) : null}
                  </h3>
                  <span className="text-xs text-ink-500 tnum">
                    {group.total}
                  </span>
                </div>
                {group.tasks.length === 0 ? (
                  <p className="px-4 py-3 text-sm text-ink-500">Nothing here.</p>
                ) : (
                  <CappedList visible={5} className="divide-y divide-ink-100">
                    {group.tasks.map((task) => (
                      <TaskListItem
                        key={task.id}
                        task={task}
                        timerRunning={Boolean(timer)}
                        timing={timer?.taskId === task.id}
                        canReschedule
                      />
                    ))}
                  </CappedList>
                )}
                {group.total > group.tasks.length ? (
                  <p className="border-t border-ink-200 px-4 py-1.5 text-xs text-ink-500">
                    {group.title === "Today" ? "The oldest " : "The first "}
                    {group.tasks.length} of {group.total} are listed here. The rest
                    are on their projects.
                  </p>
                ) : null}
              </section>
            ))}

            {beyond > 0 ? (
              <p className="text-xs text-ink-500">
                {beyond} more {beyond === 1 ? "task is" : "tasks are"} due after{" "}
                {formatShort(horizon)} — not shown here. They&apos;re on their projects.
              </p>
            ) : null}
          </div>
        </div>

        <div className="space-y-6">
          <section className="card p-4">
            <h2 className="mb-3 text-sm font-semibold text-ink-900">Log time</h2>
            <LogTimeForm
              projects={loggableProjects}
              defaultDate={toISODate(now)}
              earliestDate={
                lockState.lockedThrough
                  ? toISODate(addDays(lockState.lockedThrough, 1))
                  : undefined
              }
              compact
            />
          </section>

          <section className="card overflow-hidden">
            <h2 className="border-b border-ink-200 px-4 py-2.5 text-sm font-semibold text-ink-900">
              Recent entries
            </h2>
            {recentEntries.length === 0 ? (
              <p className="px-4 py-6 text-sm text-ink-500">
                Nothing logged in the last two weeks.
              </p>
            ) : (
              <ul className="divide-y divide-ink-100">
                {recentEntries.map((entry) => (
                  <li
                    key={entry.id}
                    className="flex items-start gap-2 px-4 py-2.5 text-sm"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-ink-800">
                        {entry.task?.name ?? entry.project.name}
                      </div>
                      <div className="truncate text-xs text-ink-500">
                        {formatMedium(entry.date)} · {entry.project.name}
                        {entry.notes ? ` · ${entry.notes}` : ""}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-medium tnum text-ink-900">
                        {formatHours(entry.minutes)}h
                      </div>
                      {entry.billable && entry.billRateCents > 0 ? (
                        <div className="text-xs tnum text-ink-500">
                          {formatMoney(
                            Math.round((entry.minutes * entry.billRateCents) / 60),
                          )}
                        </div>
                      ) : null}
                    </div>
                    {isLocked(entry.date, lockState) ? (
                      <span
                        className="shrink-0 px-1 text-xs text-ink-400"
                        title="This month has been closed"
                      >
                        closed
                      </span>
                    ) : (
                      <form action={deleteTimeEntryAction} className="shrink-0">
                        <input type="hidden" name="id" value={entry.id} />
                        <button
                          type="submit"
                          aria-label="Delete entry"
                          className="px-1 text-ink-400 hover:text-bad-700"
                        >
                          ×
                        </button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
