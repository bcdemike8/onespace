import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { toISODate, today } from "@/lib/dates";
import { PageHeader } from "@/components/ui";
import { loadDealChoices } from "@/lib/crm/deal-choices";
import { NewProjectForm, type TemplateOption } from "./NewProjectForm";

export const dynamic = "force-dynamic";

export default async function NewProjectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  // Anyone signed in. Starting a piece of work is the ordinary act of
  // working here, not an administrative one, and the people who actually
  // start projects are the consultants delivering them.
  const user = await requireUser();
  // Arriving from a deal's "Add" button: start with that deal picked.
  const { dealId: fromDealId } = await searchParams;

  const [templates, clients, partners, people, dealChoices] = await Promise.all([
    db.projectTemplate.findMany({
      where: { archivedAt: null },
      include: { tasks: { select: { estimatedHours: true, offsetDays: true } } },
      orderBy: { name: "asc" },
    }),
    db.client.findMany({
      where: { archivedAt: null },
      select: { id: true, name: true, domains: { select: { domain: true } } },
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
    loadDealChoices(),
  ]);

  const fromDeal = fromDealId
    ? (dealChoices.find((d) => d.id === fromDealId) ?? null)
    : null;

  // Asked for a deal that can't take a project - say why, rather than
  // quietly showing a form with no deal picked.
  const unavailable =
    fromDealId && !fromDeal
      ? await db.deal.findUnique({
          where: { id: fromDealId },
          select: {
            name: true,
            stage: true,
            project: { select: { id: true, name: true } },
          },
        })
      : null;

  const options: TemplateOption[] = templates.map((t) => {
    const offsets = t.tasks
      .map((task) => task.offsetDays)
      .filter((o): o is number => o !== null);

    return {
      id: t.id,
      name: t.name,
      groupName: t.groupName,
      description: t.description,
      taskCount: t.tasks.length,
      totalHours:
        Math.round(
          t.tasks.reduce((sum, task) => sum + (task.estimatedHours ?? 0), 0) * 100,
        ) / 100,
      spanDays: offsets.length ? Math.max(...offsets) : null,
    };
  });

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="New project"
        subtitle="Pick a template, name it, set the start date, and link the deal it was sold on."
        actions={
          <Link
            href={fromDealId ? `/crm/deals/${fromDealId}` : "/projects"}
            className="btn-secondary"
          >
            Cancel
          </Link>
        }
      />
      {unavailable ? (
        <p className="mb-4 rounded-lg border border-warn-500/30 bg-warn-50 px-3 py-2 text-sm text-warn-700">
          {unavailable.project ? (
            <>
              &ldquo;{unavailable.name}&rdquo; already has a project:{" "}
              <Link href={`/projects/${unavailable.project.id}`} className="underline">
                {unavailable.project.name}
              </Link>
              .
            </>
          ) : unavailable.stage === "CLOSED_LOST" ? (
            <>&ldquo;{unavailable.name}&rdquo; was lost, so a project can&apos;t come from it.</>
          ) : (
            <>&ldquo;{unavailable.name}&rdquo; can&apos;t be linked - its client is archived.</>
          )}
        </p>
      ) : null}
      <NewProjectForm
        defaultOwnerId={user.id}
        templates={options}
        clients={clients.map((c) => ({
          id: c.id,
          name: c.name,
          domains: c.domains.map((d) => d.domain),
        }))}
        partners={partners}
        people={people}
        deals={dealChoices}
        initialDeal={fromDeal}
        defaultStart={toISODate(today())}
      />
    </div>
  );
}
