import Link from "next/link";
import type { BillingType, ProjectStatus } from "@prisma/client";
import { isAdmin, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatMedium, relativeDueLabel, toISODate, today } from "@/lib/dates";
import { formatHours, formatMoney, pct } from "@/lib/format";
import { EmptyState, PageHeader, ProgressBar } from "@/components/ui";
import { AutoSubmitSelect } from "@/components/AutoSubmitSelect";
import { BILLING_TYPES, BillingTypeBadge } from "@/components/BillingTypeField";
import { SortHeader, type SortDir } from "@/components/SortHeader";
import { StatusCell } from "./StatusCell";
import { ProjectTable } from "./ProjectTable";
import { searchText } from "@/lib/search";
import {
  clearOnHoldNoticeAction,
  setProjectOwnerAction,
} from "@/app/actions/projects";
import { SubmitButton } from "@/components/SubmitButton";
import { orgTimezone } from "@/lib/google/sync";
import { updateAlert, updateDue } from "@/lib/update-due";
import { statusCounts } from "@/lib/project-counts";

export const dynamic = "force-dynamic";

const STATUS_TABS: { value: string; label: string }[] = [
  { value: "mine", label: "Mine" },
  { value: "open", label: "Open" },
  { value: "ACTIVE", label: "Active" },
  { value: "ON_HOLD", label: "On hold" },
  { value: "COMPLETED", label: "Completed" },
  { value: "ARCHIVED", label: "Archived" },
  { value: "all", label: "All" },
];

const BUDGET_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "Any budget" },
  { value: "over", label: "Over budget" },
  { value: "risk", label: "85% or more" },
  { value: "none", label: "No budget set" },
  { value: "under", label: "Under 85%" },
];

const HEALTH_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "Any status" },
  { value: "OFF_TRACK", label: "Off track" },
  { value: "AT_RISK", label: "At risk" },
  { value: "ON_TRACK", label: "On track" },
  { value: "owed", label: "Weekly update owed" },
  { value: "missed", label: "Missed Monday's update" },
  { value: "due", label: "Update due by Monday" },
  { value: "none", label: "Never posted an update" },
  { value: "attention", label: "At risk or off track" },
];

/** How health sorts: worst first, then anything never updated. */
const HEALTH_RANK: Record<string, number> = {
  OFF_TRACK: 0,
  AT_RISK: 1,
  ON_TRACK: 2,
};

type SortColumn =
  | "project"
  | "owner"
  | "health"
  | "due"
  | "open"
  | "hours"
  | "budget";

export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireUser();
  const admin = isAdmin(user);
  const params = await searchParams;

  // Everyone lands on their own projects. On Mine the Owner dropdown shows
  // the viewer; picking anybody else (or Anyone) is a request to look
  // past Mine, so it moves to Open with that owner rather than being
  // silently overruled by the tab.
  const requested = params.status ?? "mine";
  const status =
    requested === "mine" &&
    params.owner !== undefined &&
    params.owner !== user.id
      ? "open"
      : requested;
  const clientId = params.client ?? "";
  const partnerId = params.partner ?? "";
  const ownerId = params.owner ?? "";
  const budget = params.budget ?? "";
  const health = params.health ?? "";
  const billing = params.billing ?? "";
  const sort = (params.sort ?? "due") as SortColumn;
  const dir: SortDir = params.dir === "desc" ? "desc" : "asc";

  const statusWhere =
    status === "all"
      ? {}
      : status === "open" || status === "mine"
        ? { status: { in: ["ACTIVE", "ON_HOLD"] as ProjectStatus[] } }
        : { status: status as ProjectStatus };

  // The Mine tab and the owner dropdown are the same filter; the tab wins.
  const owner =
    status === "mine"
      ? { ownerId: user.id }
      : ownerId === "none"
        ? { ownerId: null }
        : ownerId
          ? { ownerId }
          : {};

  // Admins are told when a project goes on hold, until one of them clears
  // it. A project resumed in the meantime has already dropped off.
  const reviewingHolds = admin && params.onhold === "review";
  const holdNotices = admin
    ? await db.project.findMany({
        where: {
          status: "ON_HOLD",
          onHoldAt: { not: null },
          onHoldClearedAt: null,
        },
        select: {
          id: true,
          name: true,
          onHoldAt: true,
          onHoldReason: true,
          onHoldBy: { select: { name: true } },
          owner: { select: { name: true } },
          client: { select: { name: true } },
        },
        orderBy: { onHoldAt: "desc" },
      })
    : [];

  const [projects, clients, partners, people] = await Promise.all([
    db.project.findMany({
      where: {
        ...statusWhere,
        ...owner,
        ...(clientId ? { clientId } : {}),
        ...(partnerId ? { partnerId } : {}),
        ...(billing ? { billingType: billing as BillingType } : {}),
      },
      select: {
        id: true,
        name: true,
        code: true,
        status: true,
        billingType: true,
        dueDate: true,
        budgetHours: true,
        budgetCents: true,
        client: { select: { id: true, name: true } },
        partner: { select: { name: true } },
        ownerId: true,
        owner: { select: { name: true } },
        createdAt: true,
        _count: { select: { tasks: true } },
      },
    }),
    db.client.findMany({
      where: { archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    db.partner.findMany({
      where: { archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    db.user.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const ids = projects.map((p) => p.id);

  // One row per project's most recent update, resolved in JS — "latest per
  // group" is awkward in SQL and the volume here doesn't warrant the trick.
  const [minutesByProject, openTaskCounts, latestUpdates] = await Promise.all([
    db.timeEntry.groupBy({
      by: ["projectId"],
      where: { projectId: { in: ids } },
      _sum: { minutes: true },
    }),
    db.task.groupBy({
      by: ["projectId"],
      where: { projectId: { in: ids }, status: { not: "DONE" } },
      _count: { _all: true },
    }),
    db.statusUpdate.findMany({
      where: { projectId: { in: ids } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      select: { projectId: true, health: true, date: true, note: true },
    }),
  ]);

  const healthByProject = new Map<
    string,
    {
      health: (typeof latestUpdates)[number]["health"];
      date: Date;
      note: string | null;
    }
  >();
  for (const u of latestUpdates) {
    if (!healthByProject.has(u.projectId)) {
      healthByProject.set(u.projectId, {
        health: u.health,
        date: u.date,
        note: u.note,
      });
    }
  }

  const minutes = new Map(
    minutesByProject.map((r) => [r.projectId, r._sum.minutes ?? 0]),
  );
  const openTasks = new Map(
    openTaskCounts.map((r) => [r.projectId, r._count._all]),
  );
  const now = today();
  // Weekly updates are due by end of day Monday in the org's time zone;
  // see lib/update-due. Nothing is flagged before 27 November 2026.
  const orgToday = today(await orgTimezone());
  // Default for the "as of" field in the status dialog on every row.
  const todayISO = toISODate(now);

  // Hours, open tasks and budget burn are all derived, so filtering and
  // sorting on them happens here rather than in the query.
  let rows = projects.map((p) => {
    const logged = minutes.get(p.id) ?? 0;
    const usedPct = p.budgetHours ? (logged / 60 / p.budgetHours) * 100 : null;
    const update = healthByProject.get(p.id) ?? null;
    return {
      ...p,
      logged,
      open: openTasks.get(p.id) ?? 0,
      usedPct,
      health: update?.health ?? null,
      healthDate: update?.date ?? null,
      healthNote: update?.note ?? null,
      due: updateDue({
        today: orgToday,
        lastUpdate: update?.date ?? null,
        projectCreated: p.createdAt,
        active: p.status === "ACTIVE",
      }),
    };
  });

  // Counted before any filtering, so the header says how many are owed
  // across the tab, not just among the rows a filter left showing.
  const updatesOverdue = rows.filter((r) => r.due.state === "overdue").length;
  const updatesDue = rows.filter((r) => r.due.state === "due").length;
  // Status updates are only chased on active work. A project on hold,
  // completed or archived that never had one isn't owed one, on any tab.
  const isActive = (r: { status: ProjectStatus }) => r.status === "ACTIVE";
  const neverPosted = rows.filter((r) => r.health === null && isActive(r)).length;

  if (health === "owed")
    rows = rows.filter((r) => r.due.state === "overdue" || r.due.state === "due");
  else if (health === "missed") rows = rows.filter((r) => r.due.state === "overdue");
  else if (health === "due") rows = rows.filter((r) => r.due.state === "due");
  else if (health === "none")
    rows = rows.filter((r) => r.health === null && isActive(r));
  else if (health === "attention")
    rows = rows.filter(
      (r) => r.health === "AT_RISK" || r.health === "OFF_TRACK",
    );
  else if (health) rows = rows.filter((r) => r.health === health);

  if (budget === "over")
    rows = rows.filter((r) => r.usedPct !== null && r.usedPct > 100);
  if (budget === "risk")
    rows = rows.filter((r) => r.usedPct !== null && r.usedPct >= 85);
  if (budget === "under")
    rows = rows.filter((r) => r.usedPct !== null && r.usedPct < 85);
  if (budget === "none") rows = rows.filter((r) => r.usedPct === null);

  const factor = dir === "asc" ? 1 : -1;
  // Projects with nothing in the sorted column sink to the bottom either way,
  // rather than crowding the top of a descending sort.
  const nullsLast = (a: number | null, b: number | null) => {
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return (a - b) * factor;
  };

  rows.sort((a, b) => {
    switch (sort) {
      case "project":
        return a.name.localeCompare(b.name) * factor;
      case "health":
        return (
          nullsLast(
            a.health ? HEALTH_RANK[a.health] : null,
            b.health ? HEALTH_RANK[b.health] : null,
          ) || a.name.localeCompare(b.name)
        );
      case "owner":
        return (
          (a.owner?.name ?? "~").localeCompare(b.owner?.name ?? "~") * factor ||
          a.name.localeCompare(b.name)
        );
      case "open":
        return (a.open - b.open) * factor || a.name.localeCompare(b.name);
      case "hours":
        return (a.logged - b.logged) * factor || a.name.localeCompare(b.name);
      case "budget":
        return nullsLast(a.usedPct, b.usedPct) || a.name.localeCompare(b.name);
      case "due":
      default:
        return (
          nullsLast(
            a.dueDate ? a.dueDate.getTime() : null,
            b.dueDate ? b.dueDate.getTime() : null,
          ) || a.name.localeCompare(b.name)
        );
    }
  });

  // The status-update views are chase lists, and each project is one
  // owner's to post. Grouping by owner makes it a list per person; the
  // chosen sort still applies inside each group.
  const groupByOwner = ["missed", "due", "owed", "none"].includes(health);
  if (groupByOwner) {
    rows.sort((a, b) => {
      if (!a.owner !== !b.owner) return a.owner ? -1 : 1; // No owner last
      return (a.owner?.name ?? "").localeCompare(b.owner?.name ?? "");
    });
  }

  const query = (overrides: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    const merged = {
      status,
      client: clientId,
      partner: partnerId,
      owner: ownerId,
      budget,
      health,
      sort,
      dir,
      ...overrides,
    };
    for (const [k, v] of Object.entries(merged)) if (v) q.set(k, String(v));
    return `/projects?${q.toString()}`;
  };

  const filtered = Boolean(
    clientId || partnerId || ownerId || budget || health || billing,
  );
  const totalHours = rows.reduce((s, r) => s + r.logged, 0);
  // Mine, Open and All mix statuses, so say how many of each are showing.
  // A tab of one status ("6 projects · 6 active") gets no breakdown.
  const byStatus = statusCounts(rows);

  return (
    <div>
      <PageHeader
        title="Projects"
        subtitle={[
          `${rows.length} ${rows.length === 1 ? "project" : "projects"}`,
          ...(byStatus.length > 1 ? byStatus : []),
          `${formatHours(totalHours)}h logged against them`,
        ].join(" · ")}
        actions={
          <>
            <Link href="/projects/no-deal" className="btn-secondary">
              Without a deal
            </Link>
            <Link href="/projects/new" className="btn-primary">
              New project
            </Link>
          </>
        }
      />

      {reviewingHolds ? (
        <section className="card mb-4 overflow-hidden" aria-labelledby="holds-title">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-200 px-4 py-3">
            <h2 id="holds-title" className="text-sm font-semibold text-ink-900">
              Recently put on hold{" "}
              <span className="font-normal text-ink-500 tnum">
                · {holdNotices.length}
              </span>
            </h2>
            <div className="flex items-center gap-2">
              {holdNotices.length > 1 ? (
                <form action={clearOnHoldNoticeAction}>
                  <input type="hidden" name="all" value="1" />
                  <SubmitButton pendingLabel="Clearing…" className="btn-secondary">
                    Clear all
                  </SubmitButton>
                </form>
              ) : null}
              <Link href={query({})} className="btn-secondary">
                Close
              </Link>
            </div>
          </div>
          {holdNotices.length === 0 ? (
            <p className="px-4 py-3 text-sm text-ink-500">
              You&apos;re all caught up: nothing new has been put on hold.
            </p>
          ) : (
            <ul className="divide-y divide-ink-100">
              {holdNotices.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
                >
                  <div className="min-w-[14rem] flex-1">
                    <Link
                      href={`/projects/${p.id}`}
                      className="text-sm font-medium text-ink-900 hover:text-brand-700"
                    >
                      {p.name}
                    </Link>
                    <div className="mt-0.5 text-xs text-ink-500">
                      {[
                        p.client?.name ?? "No client",
                        p.owner ? `Owner: ${p.owner.name}` : "No owner",
                        `Put on hold by ${p.onHoldBy?.name ?? "someone"} on ${formatMedium(p.onHoldAt!)}`,
                      ].join(" · ")}
                    </div>
                    <p className="mt-1 text-sm text-ink-700">
                      {p.onHoldReason ? (
                        <>&ldquo;{p.onHoldReason}&rdquo;</>
                      ) : (
                        <span className="text-ink-400">No reason given</span>
                      )}
                    </p>
                  </div>
                  <form action={clearOnHoldNoticeAction}>
                    <input type="hidden" name="id" value={p.id} />
                    <SubmitButton pendingLabel="Clearing…" className="btn-secondary">
                      Clear
                    </SubmitButton>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : holdNotices.length > 0 ? (
        <p
          role="status"
          className="mb-4 rounded-lg border border-brand-200 bg-brand-50 px-4 py-2.5 text-sm text-brand-700"
        >
          <span className="font-medium">
            {holdNotices.length} {holdNotices.length === 1 ? "project was" : "projects were"} put
            on hold recently.
          </span>{" "}
          <Link
            href={`${query({})}&onhold=review`}
            className="font-medium underline"
          >
            Review {holdNotices.length === 1 ? "it" : "them"}
          </Link>
        </p>
      ) : null}

      {updatesOverdue + updatesDue + neverPosted > 0 ? (
        <div
          role="status"
          className={`mb-4 rounded-lg border px-4 py-2.5 text-sm ${
            updatesOverdue > 0
              ? "border-bad-500/30 bg-bad-50 text-bad-700"
              : "border-warn-500/30 bg-warn-50 text-warn-700"
          }`}
        >
          <p className="font-medium">Weekly status updates are due by end of day Monday.</p>
          <ul className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
            {[
              {
                n: updatesOverdue,
                text: `missed Monday's update`,
                filter: "missed",
              },
              {
                n: updatesDue,
                text: `due by end of day Monday`,
                filter: "due",
              },
              {
                n: neverPosted,
                text: `never posted an update`,
                filter: "none",
              },
            ]
              .filter((b) => b.n > 0)
              .map((b) => (
                <li key={b.filter}>
                  {health === b.filter ? (
                    <span className="font-medium">
                      {b.n} {b.text}
                    </span>
                  ) : (
                    <Link href={query({ health: b.filter })} className="underline">
                      {b.n} {b.text}
                    </Link>
                  )}
                </li>
              ))}
            {["missed", "due", "owed", "none"].includes(health) ? (
              <li className="sm:ml-auto">
                <Link
                  href={query({ health: "" })}
                  className="font-medium underline"
                >
                  ← Show all projects
                </Link>
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}

      <div className="mb-4 flex flex-wrap gap-1">
        {STATUS_TABS.map((tab) => (
          <Link
            key={tab.value}
            href={query({
              status: tab.value,
              owner: tab.value === "mine" || status === "mine" ? "" : ownerId,
            })}
            className={`rounded-lg px-2.5 py-1.5 text-sm font-medium ${
              status === tab.value
                ? "bg-ink-900 text-white"
                : "text-ink-600 hover:bg-ink-100"
            }`}
          >
            {tab.label}
          </Link>
        ))}
      </div>

      <form className="card mb-4 flex flex-wrap items-end gap-3 p-4">
        <input type="hidden" name="status" value={status} />
        <input type="hidden" name="sort" value={sort} />
        <input type="hidden" name="dir" value={dir} />

        <div className="min-w-[10rem] flex-1">
          <label className="label" htmlFor="f-owner">
            Owner
          </label>
          <select
            id="f-owner"
            name="owner"
            defaultValue={status === "mine" ? user.id : ownerId}
            className="input"
          >
            <option value="">Anyone</option>
            <option value="none">Unassigned</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-[10rem] flex-1">
          <label className="label" htmlFor="f-client">
            Client
          </label>
          <select
            id="f-client"
            name="client"
            defaultValue={clientId}
            className="input"
          >
            <option value="">All clients</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-[10rem] flex-1">
          <label className="label" htmlFor="f-partner">
            Partner
          </label>
          <select
            id="f-partner"
            name="partner"
            defaultValue={partnerId}
            className="input"
          >
            <option value="">All partners</option>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-[10rem] flex-1">
          <label className="label" htmlFor="f-health">
            Project status
          </label>
          <select
            id="f-health"
            name="health"
            defaultValue={health}
            className="input"
          >
            {HEALTH_FILTERS.map((h) => (
              <option key={h.value} value={h.value}>
                {h.label}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-[10rem] flex-1">
          <label className="label" htmlFor="f-billing">
            Billing
          </label>
          <select
            id="f-billing"
            name="billing"
            defaultValue={billing}
            className="input"
          >
            <option value="">All billing</option>
            {BILLING_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-[10rem] flex-1">
          <label className="label" htmlFor="f-budget">
            Budget
          </label>
          <select
            id="f-budget"
            name="budget"
            defaultValue={budget}
            className="input"
          >
            {BUDGET_FILTERS.map((b) => (
              <option key={b.value} value={b.value}>
                {b.label}
              </option>
            ))}
          </select>
        </div>

        <button type="submit" className="btn-secondary">
          Apply
        </button>
        {filtered ? (
          <Link
            href={query({
              client: "",
              partner: "",
              owner: "",
              budget: "",
              health: "",
              billing: "",
            })}
            className="btn-ghost"
          >
            Clear
          </Link>
        ) : null}
      </form>

      {rows.length === 0 ? (
        <EmptyState
          title={
            status === "mine"
              ? "No open projects are assigned to you."
              : filtered
                ? "Nothing matches those filters."
                : "No projects here yet."
          }
          body={
            status === "mine"
              ? "Projects show up here once someone sets you as their owner."
              : filtered
                ? "Try clearing a filter, or widening the status tab."
                : "Build a template first, then spin up projects from it in a couple of clicks."
          }
          action={
            !filtered && status !== "mine"
              ? { href: "/projects/new", label: "Create a project" }
              : undefined
          }
        />
      ) : (
        <ProjectTable
          initialQuery={params.q ?? ""}
          allHref={query({ status: "all" })}
          narrowed={filtered || status !== "all"}
          grouped={groupByOwner}
          header={
            <tr>
              <SortHeader
                label="Project"
                column="project"
                activeColumn={sort}
                activeDir={dir}
                href={(c, d) => query({ sort: c, dir: d })}
              />
              <SortHeader
                label="Owner"
                column="owner"
                activeColumn={sort}
                activeDir={dir}
                href={(c, d) => query({ sort: c, dir: d })}
              />
              <SortHeader
                label="Status"
                column="health"
                activeColumn={sort}
                activeDir={dir}
                href={(c, d) => query({ sort: c, dir: d })}
              />
              <SortHeader
                label="Due"
                column="due"
                activeColumn={sort}
                activeDir={dir}
                href={(c, d) => query({ sort: c, dir: d })}
              />
              <SortHeader
                label="Open tasks"
                column="open"
                activeColumn={sort}
                activeDir={dir}
                defaultDir="desc"
                align="right"
                href={(c, d) => query({ sort: c, dir: d })}
              />
              <SortHeader
                label="Hours"
                column="hours"
                activeColumn={sort}
                activeDir={dir}
                defaultDir="desc"
                align="right"
                href={(c, d) => query({ sort: c, dir: d })}
              />
              <SortHeader
                label="Budget used"
                column="budget"
                activeColumn={sort}
                activeDir={dir}
                defaultDir="desc"
                href={(c, d) => query({ sort: c, dir: d })}
              />
            </tr>
          }
          rows={rows.map((project) => {
            const overdue =
              project.dueDate &&
              project.dueDate < now &&
              project.status === "ACTIVE";

            return {
              key: project.id,
              group: project.owner?.name ?? "No owner",
              // What somebody would actually type to find this row.
              text: searchText(
                project.name,
                project.code,
                project.client?.name,
                project.partner?.name,
                project.owner?.name,
              ),
              node: (
                <tr key={project.id} className="hover:bg-ink-50/60">
                  <td className="td">
                    <Link
                      href={`/projects/${project.id}`}
                      className="font-medium text-ink-900 hover:text-brand-700"
                    >
                      {project.name}
                    </Link>
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-ink-500">
                      <span>
                        {project.client?.name ?? "No client"}
                        {project.partner
                          ? ` · via ${project.partner.name}`
                          : ""}
                        {project.code ? ` · ${project.code}` : ""}
                      </span>
                      <BillingTypeBadge type={project.billingType} />
                    </div>
                  </td>

                  <td className="td">
                    {admin ? (
                      <form action={setProjectOwnerAction}>
                        <input type="hidden" name="id" value={project.id} />
                        <AutoSubmitSelect
                          name="ownerId"
                          ariaLabel={`Owner of ${project.name}`}
                          defaultValue={project.ownerId ?? ""}
                          className={`input w-36 py-1 text-xs ${
                            project.ownerId ? "" : "text-ink-400"
                          }`}
                          options={[
                            { value: "", label: "— unassigned —" },
                            ...people.map((p) => ({
                              value: p.id,
                              label: p.name,
                            })),
                          ]}
                        />
                      </form>
                    ) : (
                      <span className="text-sm text-ink-600">
                        {project.owner?.name ?? "—"}
                      </span>
                    )}
                  </td>

                  <td className="td">
                    <StatusCell
                      projectId={project.id}
                      projectName={project.name}
                      health={project.health}
                      note={project.healthNote}
                      today={todayISO}
                      subtitleTone={
                        updateAlert(project.due, orgToday)?.tone ??
                        (project.health === null && isActive(project) ? "warn" : undefined)
                      }
                      subtitle={
                        updateAlert(project.due, orgToday)?.label ??
                        (project.health === null && isActive(project)
                          ? "Never posted an update"
                          : [
                              project.healthDate
                                ? `as of ${formatMedium(project.healthDate)}`
                                : null,
                              // The workflow state only earns space when it
                              // isn't the default.
                              project.status !== "ACTIVE"
                                ? project.status.replace("_", " ").toLowerCase()
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" · "))
                      }
                    />
                  </td>

                  <td className="td text-sm">
                    {project.dueDate ? (
                      <span
                        className={overdue ? "font-medium text-bad-700" : ""}
                      >
                        {formatMedium(project.dueDate)}
                        <div className="text-xs text-ink-500">
                          {relativeDueLabel(project.dueDate, now)}
                        </div>
                      </span>
                    ) : (
                      <span className="text-ink-400">—</span>
                    )}
                  </td>

                  <td className="td text-right tnum">
                    {project.open}
                    <span className="text-ink-400">
                      /{project._count.tasks}
                    </span>
                  </td>

                  <td className="td text-right tnum font-medium">
                    {formatHours(project.logged)}
                    {project.budgetHours ? (
                      <span className="text-ink-400">
                        {" "}
                        / {project.budgetHours}
                      </span>
                    ) : null}
                  </td>

                  <td className="td w-48">
                    {project.budgetHours ? (
                      <ProgressBar
                        value={project.logged / 60}
                        max={project.budgetHours}
                        label={`${pct(project.logged / 60, project.budgetHours)}% of ${
                          project.budgetHours
                        }h${
                          project.budgetCents
                            ? ` · ${formatMoney(project.budgetCents)} budget`
                            : ""
                        }`}
                      />
                    ) : (
                      <span className="text-xs text-ink-400">
                        No budget set
                      </span>
                    )}
                  </td>
                </tr>
              ),
            };
          })}
        />
      )}
    </div>
  );
}
