/**
 * File logged calls to their projects, once, for the calls from before the
 * app did it by itself.
 *
 *   npm run meetings:file                         dry run, from 31 August
 *   npm run meetings:file -- --from=2026-08-31    dry run, from that day
 *   npm run meetings:file -- --apply              do it
 *
 * Until now a call marked "Already logged" was never filed to a project, so
 * it never showed in the project's Calls. This files each one to the project
 * the sync suggested for it - the guess already on the call, nothing new
 * worked out - and takes the project off any call that was set aside, since
 * a Removed, Cleared or Not billable call belongs to no project.
 *
 * A dry run by default: it lists every call it would change, project by
 * project, and changes nothing. Read it, then run it again with --apply.
 * Anything filed wrong can be moved on the call's own page.
 *
 * Calls with time on the timesheet are already filed through their entry and
 * stay where they are. Nothing is deleted and no time is touched.
 */

import "./load-env";
import { requireDatabaseUrl } from "./load-env";
import { requireCurrentClient } from "./check-generated-client";
import { db } from "@/lib/db";
import { planFiling } from "@/lib/meeting-filing";

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const hit = args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return undefined;
  const at = hit.indexOf("=");
  return at === -1 ? "" : hit.slice(at + 1).trim();
};

const day = (d: Date) => d.toISOString().slice(0, 10);

async function main() {
  requireDatabaseUrl();
  requireCurrentClient();

  const fromRaw = flag("from") || "2026-08-31";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromRaw)) {
    console.log(`\n"${fromRaw}" isn't a day. Give it as 2026-08-31.\n`);
    process.exit(1);
  }
  const from = new Date(`${fromRaw}T00:00:00Z`);
  const apply = flag("apply") !== undefined;

  const [earliest, rows, projects] = await Promise.all([
    db.meeting.findFirst({ orderBy: { startsAt: "asc" }, select: { startsAt: true } }),
    db.meeting.findMany({
      where: {
        OR: [
          { status: "ACCEPTED", startsAt: { gte: from } },
          // Set-aside calls lose their project whenever they were from.
          { status: "DISMISSED", projectId: { not: null } },
        ],
      },
      orderBy: { startsAt: "asc" },
      select: {
        id: true,
        title: true,
        startsAt: true,
        status: true,
        noClient: true,
        loggedByHand: true,
        setAside: true,
        projectId: true,
        suggestedProjectId: true,
        timeEntry: { select: { projectId: true } },
        user: { select: { name: true } },
      },
    }),
    db.project.findMany({
      select: { id: true, name: true, client: { select: { name: true } } },
    }),
  ]);

  const projectName = new Map(
    projects.map((p) => [p.id, p.client ? `${p.client.name} — ${p.name}` : p.name]),
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const plan = planFiling(
    rows.map((r) => ({
      id: r.id,
      status: r.status,
      noClient: r.noClient,
      projectId: r.projectId,
      suggestedProjectId: r.suggestedProjectId,
      entryProjectId: r.timeEntry?.projectId ?? null,
    })),
  );

  const line = (id: string, extra = "") => {
    const m = byId.get(id)!;
    return `    ${day(m.startsAt)}  ${m.title}  (${m.user.name})${extra}`;
  };
  const grouped = <T extends { projectId: string }>(items: T[]) => {
    const groups = new Map<string, T[]>();
    for (const i of items) groups.set(i.projectId, [...(groups.get(i.projectId) ?? []), i]);
    return [...groups.entries()].sort(([a], [b]) =>
      (projectName.get(a) ?? a).localeCompare(projectName.get(b) ?? b),
    );
  };

  console.log("");
  console.log(
    `Earliest call in the database: ${earliest ? day(earliest.startsAt) : "none"}. ` +
      `Logged calls from ${fromRaw} are looked at.`,
  );

  console.log(`\nTo file to a project (${plan.file.length}):`);
  for (const [projectId, items] of grouped(plan.file)) {
    console.log(`\n  ${projectName.get(projectId) ?? projectId}  · ${items.length}`);
    for (const i of items) {
      console.log(line(i.id, i.reason === "time entry" ? "  [to match its time entry]" : ""));
    }
  }

  console.log(`\nTo take off a project - set aside, so no project (${plan.unfile.length}):`);
  for (const [projectId, items] of grouped(plan.unfile)) {
    console.log(`\n  ${projectName.get(projectId) ?? projectId}  · ${items.length}`);
    for (const i of items) {
      const m = byId.get(i.id)!;
      const why =
        m.setAside === "REMOVED" ? "removed" : m.setAside === "BACKLOG" ? "cleared" : "not billable";
      console.log(line(i.id, `  [${why}]`));
    }
  }

  console.log(
    `\nLogged by hand with no suggested project, left alone (${plan.unmatched.length}).` +
      (plan.unmatched.length ? " File these on each call's page:" : ""),
  );
  for (const id of plan.unmatched) console.log(line(id));

  if (!apply) {
    console.log("\nDry run - nothing changed. Run again with --apply to do it.\n");
    await db.$disconnect();
    return;
  }

  // The status in each where, so a call somebody changed since this read
  // is left as they left it.
  const results = await db.$transaction([
    ...plan.file.map((f) =>
      db.meeting.updateMany({
        where: { id: f.id, status: "ACCEPTED" },
        data: { projectId: f.projectId },
      }),
    ),
    ...plan.unfile.map((u) =>
      db.meeting.updateMany({
        where: { id: u.id, status: "DISMISSED" },
        data: { projectId: null },
      }),
    ),
  ]);
  const filed = results.slice(0, plan.file.length).reduce((n, r) => n + r.count, 0);
  const unfiled = results.slice(plan.file.length).reduce((n, r) => n + r.count, 0);
  console.log(`\nDone: filed ${filed}, took ${unfiled} off a project.\n`);
  await db.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await db.$disconnect();
  process.exit(1);
});
