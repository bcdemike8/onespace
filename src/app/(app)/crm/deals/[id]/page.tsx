import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatMedium, toISODate } from "@/lib/dates";
import { STAGE_LABEL, money, stagePath } from "@/lib/crm/view";
import { dealHours, hoursLabel, hoursNote } from "@/lib/crm/hours";
import { Field, Figure, Related, Section } from "@/components/crm/Record";
import { DealContacts } from "@/components/crm/DealContacts";
import { DealFiles } from "@/components/crm/DealFiles";
import { contactName } from "@/lib/crm/contact-roles";
import { cloneDealAction } from "@/app/actions/crm-records";
import { contactOptions } from "@/lib/crm/options";
import { StagePath } from "@/components/crm/StagePath";
import { PageHeader } from "@/components/ui";
import { InvoiceMark } from "@/components/crm/InvoiceMark";
import { LinkExistingProject } from "@/components/crm/LinkExistingProject";
import { invoiceSentText, isInvoiced } from "@/lib/crm/invoice";

export const dynamic = "force-dynamic";

/**
 * One deal, laid out the way Salesforce laid out an Opportunity.
 *
 * Same sections, same order, same two columns: Opportunity Information,
 * Opportunity Detail, Billing Notes, Project Notes, Other Information,
 * System Information - with the stage path across the top and the related
 * lists down the right. Nobody should have to learn where anything went.
 *
 * Empty fields are shown as "—" rather than hidden, which is a reversal of
 * what this page used to do. Hiding them made a tidier screen and a worse
 * one: the blanks on a deal are the unbilled invoice and the audit nobody
 * booked, and a field that disappears when unfilled can never be noticed as
 * missing. The account page settled this argument first; this follows it.
 *
 * What Salesforce could not do is the right-hand rail's last card: the
 * project this deal turned into, and the hours actually worked on it.
 */
export default async function DealPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireUser();
  const { id } = await params;

  const deal = await db.deal.findUnique({
    where: { id },
    include: {
      client: { select: { id: true, name: true, accountType: true } },
      partner: { select: { name: true } },
      owner: { select: { name: true } },
      leadConsultant: { select: { name: true } },
      secondaryConsultant: { select: { name: true } },
      primaryContact: {
        select: { id: true, firstName: true, lastName: true, email: true, title: true },
      },
      billingContact: {
        select: { id: true, firstName: true, lastName: true, email: true },
      },
      partnerAe: {
        select: { id: true, firstName: true, lastName: true, email: true, title: true },
      },
      createdBy: { select: { name: true } },
      lastModifiedBy: { select: { name: true } },
      contactRoles: {
        orderBy: [{ isPrimary: "desc" }, { role: "asc" }],
        select: {
          id: true,
          role: true,
          isPrimary: true,
          contact: {
            select: { id: true, firstName: true, lastName: true, email: true, title: true },
          },
        },
      },
      project: {
        select: {
          id: true,
          name: true,
          status: true,
          budgetHours: true,
          // The other deals on the same project: an engagement billed as a
          // deal a month runs as one project carrying all of them.
          deals: {
            select: { id: true, name: true, closeDate: true },
            orderBy: [{ closeDate: "asc" }, { name: "asc" }],
          },
        },
      },
      // Never the bytes. They live in DealFileBody precisely so that opening
      // a deal doesn't read every attachment on it.
      files: {
        orderBy: { uploadedAt: "desc" },
        select: {
          id: true,
          name: true,
          mimeType: true,
          size: true,
          uploadedAt: true,
          uploadedBy: { select: { name: true } },
        },
      },
      lines: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          productName: true,
          quantity: true,
          unitPrice: true,
          totalPrice: true,
          product: { select: { id: true, name: true, delivery: true, sowUrl: true } },
        },
      },
    },
  });

  if (!deal) notFound();

  // Everybody already on this account, so the common case - somebody who is
  // already a contact - doesn't go through the new-person form.
  const people = await contactOptions(deal.client.id);

  const hours = deal.project
    ? await db.timeEntry.aggregate({
        where: { projectId: deal.project.id },
        _sum: { minutes: true },
      })
    : null;

  // When the project carries other deals too, its budget and its logged
  // hours are the whole engagement's, not this deal's - so neither is put
  // against this deal's hours. The Project card still shows the total.
  const siblings = deal.project?.deals.filter((d) => d.id !== deal.id) ?? [];
  const shared = siblings.length > 0;

  // For "link an existing project", when there isn't one.
  const accountProjects =
    !deal.project && deal.stage !== "CLOSED_LOST"
      ? await db.project.findMany({
          // This account's projects, and ones filed under no account yet
          // (linking the deal files them under this one).
          where: {
            OR: [{ clientId: deal.client.id }, { clientId: null }],
            status: { not: "ARCHIVED" },
          },
          select: {
            id: true,
            name: true,
            status: true,
            clientId: true,
            deals: {
              select: { id: true, name: true, closeDate: true },
              orderBy: [{ closeDate: "asc" }, { name: "asc" }],
            },
          },
          orderBy: [{ startDate: { sort: "desc", nulls: "last" } }, { name: "asc" }],
        })
      : [];

  const person = (p: { firstName: string | null; lastName: string } | null) =>
    p ? [p.firstName, p.lastName].filter(Boolean).join(" ") : null;

  const when = (d: Date | null) => (d ? formatMedium(d) : null);
  const amount = deal.amount === null ? null : Number(deal.amount);
  const path = stagePath(deal.stage);

  // What the statement of work allows for, and how delivery is tracking
  // against it. The money alone never answered "is this deal worth the time".
  const worked = dealHours({
    hoursSold: deal.hoursSold,
    projectBudgetHours: shared ? null : (deal.project?.budgetHours ?? null),
    amount,
    loggedMinutes: shared ? null : (hours?._sum.minutes ?? null),
  });
  const projectLogged = dealHours({
    hoursSold: null,
    projectBudgetHours: null,
    amount: null,
    loggedMinutes: hours?._sum.minutes ?? null,
  }).logged;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title={deal.name}
        subtitle={
          <>
            <Link href={`/crm/${deal.client.id}`} className="underline">
              {deal.client.name}
            </Link>
            {deal.closeDate
              ? ` · ${deal.isClosed ? "closed" : "closing"} ${formatMedium(deal.closeDate)}`
              : ""}
          </>
        }
        actions={
          <>
            <Link href={`/crm/deals/${deal.id}/edit`} className="btn-primary btn-sm">
              Edit
            </Link>
            <form action={cloneDealAction}>
              <input type="hidden" name="id" value={deal.id} />
              <button
                type="submit"
                className="btn-secondary btn-sm"
                title="Copy this deal's scope, products and contacts into a new open opportunity"
              >
                Clone
              </button>
            </form>
          </>
        }
      />

      <div className="card mb-4 p-5">
        <StagePath
          dealId={deal.id}
          current={deal.stage}
          path={path}
          isClosed={deal.isClosed}
          isWon={deal.isWon}
        />
        <div className="mt-4 flex flex-wrap items-baseline gap-x-8 gap-y-3">
          <div>
            <p className="text-xs text-ink-500">Amount</p>
            <p className="text-3xl font-semibold tabular-nums text-ink-900">
              {money(amount)}
            </p>
          </div>
          <div>
            <p className="text-xs text-ink-500">
              Hours
              {worked.fromProject ? (
                <span className="text-ink-400"> (project budget)</span>
              ) : null}
            </p>
            <p className="text-3xl font-semibold tabular-nums text-ink-900">
              {worked.hours === null ? (
                <span className="text-ink-300">—</span>
              ) : (
                hoursLabel(worked.hours)
              )}
            </p>
            {hoursNote(worked) ? (
              <p className="text-xs text-ink-500">{hoursNote(worked)}</p>
            ) : null}
          </div>
          {/* Stage and close date only. Everything else this line could hold
              is repeated in full three inches below it. */}
          <Figure label="Stage" value={STAGE_LABEL[deal.stage]} />
          <Figure
            label={deal.isClosed ? "Closed" : "Expected close"}
            value={when(deal.closeDate) ?? "—"}
          />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <div>
          <Section title="Opportunity information">
            <Field
              label="Account name"
              value={deal.client.name}
              href={`/crm/${deal.client.id}`}
            />
            <Field label="Stage" value={STAGE_LABEL[deal.stage]} />
            <Field label="Opportunity name" value={deal.name} />
            <Field label="Amount" value={amount === null ? null : money(amount)} />
            <Field
              label="Hours"
              value={worked.hours === null ? null : `${hoursLabel(worked.hours)} hours`}
              note={
                worked.fromProject
                  ? "From the project's budget - not recorded on the deal."
                  : worked.rate !== null
                    ? `$${worked.rate.toLocaleString()} an hour`
                    : null
              }
            />
            <Field label="Type" value={deal.partner?.name ?? "Direct"} />
            <Field label="Close date" value={when(deal.closeDate)} />
            <Field
              label="Opportunity record type"
              value={deal.type === "PARTNER" ? "Partner" : "Direct"}
            />
            <Field
              label="Probability (%)"
              value={deal.probability === null ? null : `${deal.probability}%`}
            />
            <Field label="Opportunity owner" value={deal.owner?.name} />
            <Field label="Forecast category" value={deal.forecastCategory} />
            <Field label="Partner hold" value={deal.partnerHold ? "Yes" : null} />
            <Field label="Next step" value={deal.nextStep} />
            <Field label="SQL date" value={when(deal.sqlDate)} />
            <Field
              label="Deal length"
              value={deal.dealLength === null ? null : `${deal.dealLength} days`}
            />
            <Field label="SQL" value={deal.isSql ? "Yes" : null} />
            <Field label="Lost reason" value={deal.lostReason} />
            <Field
              label="Partner AE"
              value={person(deal.partnerAe)}
              note={deal.partnerAe?.title ?? deal.partnerAe?.email}
            />
            <Field label="Lost reason detail" value={deal.lostReasonDetail} />
            <Field
              label="CSAT score"
              value={deal.csatScore === null ? null : `${deal.csatScore}/10`}
            />
            <Field label="Business type" value={deal.businessType} />
            <Field label="Audit completed" value={deal.auditCompleted ? "Yes" : null} />
            <Field label="Audit completed date" value={when(deal.auditCompletedDate)} />
          </Section>

          <Section title="Opportunity detail">
            <Field label="Description" value={deal.description} wide />
          </Section>

          <Section title="Billing notes">
            <Field label="Billing notes" value={deal.billingNotes} wide />
            <Field label="Subcontract" value={deal.subcontract ? "Yes" : null} />
            <Field label="Payment terms" value={deal.paymentTerms} />
            <Field
              label="Billing contact"
              value={person(deal.billingContact)}
              href={
                deal.billingContact ? `/crm/contacts/${deal.billingContact.id}` : undefined
              }
            />
            <Field label="Invoice sent" value={invoiceSentText(deal, formatMedium)} />
            <Field label="Email" value={deal.billingContact?.email} />
            <Field label="Invoice paid" value={when(deal.invoicePaidAt)} />
            {/* Only once there is something to invoice, and only until it has
                been: the same two buttons as the Not invoiced report. */}
            {deal.isWon && !isInvoiced(deal) ? (
              <div className="sm:col-span-2">
                <dt className="text-xs text-ink-500">Mark invoice sent</dt>
                <dd className="mt-1">
                  <InvoiceMark dealId={deal.id} back={`/crm/deals/${deal.id}`} />
                </dd>
              </div>
            ) : null}
          </Section>

          <Section title="Project notes">
            <Field
              label="Primary contact"
              value={person(deal.primaryContact)}
              note={deal.primaryContact?.title ?? deal.primaryContact?.email}
              href={
                deal.primaryContact ? `/crm/contacts/${deal.primaryContact.id}` : undefined
              }
            />
            <Field label="Custom scope detail" value={deal.customScopeDetail} />
            <Field label="Lead consultant" value={deal.leadConsultant?.name} />
            <Field
              label="Performance Pulse opt-in"
              value={deal.performancePulse ? "Yes" : null}
            />
            <Field label="Secondary consultant" value={deal.secondaryConsultant?.name} />
            <Field label="3 month audit date" value={when(deal.threeMonthAuditDate)} />
            <Field label="Project start date" value={when(deal.projectStartDate)} />
            <Field label="Future phase notes" value={deal.futurePhaseNotes} />
            <Field
              label="Project completion date"
              value={when(deal.projectCompletionDate)}
            />
            <Field
              label="Project duration"
              value={
                deal.projectDuration === null ? null : `${deal.projectDuration} days`
              }
            />
          </Section>

          <Section title="Other information">
            {/* Three Salesforce lookups that have nothing to point at in
                OneSpace yet. Whatever the export carried is shown as it
                stood, rather than the row quietly disappearing. */}
            <Field label="Contract" value={deal.contractRef} />
            <Field label="Synced quote" value={deal.syncedQuoteRef} />
            <Field label="Lead source" value={deal.leadSource} />
            <Field label="Primary campaign source" value={deal.campaignSourceRef} />
          </Section>

          <Section title="System information">
            <Field
              label="Created by"
              value={deal.createdBy?.name}
              note={formatMedium(deal.firstSeenAt ?? deal.createdAt)}
            />
            <Field
              label="Last modified by"
              value={deal.lastModifiedBy?.name}
              note={when(deal.lastModifiedAt)}
            />
            <Field label="Stage last changed" value={when(deal.lastStageChangeAt)} />
            <Field label="Last activity" value={when(deal.lastActivityAt)} />
            <Field
              label="Fiscal period"
              value={
                deal.fiscalYear
                  ? `${deal.fiscalYear} Q${deal.fiscalQuarter ?? "?"}`
                  : null
              }
            />
            <Field label="Legacy id" value={deal.legacyId} />
            <Field
              label="Expected revenue"
              value={
                deal.expectedRevenue === null
                  ? null
                  : money(Number(deal.expectedRevenue))
              }
            />
            <Field label="Salesforce id" value={deal.sfdcId} />
          </Section>
        </div>

        <div className="flex flex-col gap-4">
          <DealContacts
            dealId={deal.id}
            rows={deal.contactRoles.map((r) => ({
              id: r.id,
              contactId: r.contact?.id ?? null,
              name: r.contact ? contactName(r.contact) : "",
              email: r.contact?.email ?? null,
              title: r.contact?.title ?? null,
              role: r.role,
              isPrimary: r.isPrimary,
            }))}
            choices={people}
          />

          <Related
            title="Products"
            count={deal.lines.length}
            action={
              <Link
                href={`/crm/lines/new?deal=${deal.id}`}
                className="btn-secondary btn-sm"
              >
                Add
              </Link>
            }
          >
            {deal.lines.map((l) => (
              <li key={l.id} className="py-2 text-sm">
                <div className="flex items-baseline gap-2">
                  <Link href={`/crm/lines/${l.id}`} className="text-ink-900 underline">
                    {l.product?.name ?? l.productName ?? "Unnamed product"}
                  </Link>
                  {l.product?.sowUrl ? (
                    <a
                      href={l.product.sowUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs text-brand-600 underline"
                    >
                      SOW
                    </a>
                  ) : null}
                </div>
                <p className="text-xs text-ink-500 tabular-nums">
                  {l.quantity === null ? "" : `Qty ${Number(l.quantity)} · `}
                  {l.unitPrice === null ? "" : `${money(Number(l.unitPrice))} each · `}
                  {money(l.totalPrice === null ? null : Number(l.totalPrice))}
                </p>
              </li>
            ))}
          </Related>

          <Related
            title="Project"
            count={deal.project ? 1 : 0}
            action={
              // A deal has at most one project (a project can have several
              // deals), and a lost one gets none.
              !deal.project && deal.stage !== "CLOSED_LOST" ? (
                <div className="flex gap-2">
                  <LinkExistingProject
                    dealId={deal.id}
                    clientName={deal.client.name}
                    projects={accountProjects.map((p) => ({
                      id: p.id,
                      name: p.name,
                      status: p.status,
                      deals: p.deals.map((x) => ({
                        id: x.id,
                        name: x.name,
                        closeDate: x.closeDate ? toISODate(x.closeDate) : null,
                      })),
                      unfiled: p.clientId === null,
                    }))}
                  />
                  <Link
                    href={`/projects/new?dealId=${deal.id}`}
                    className="btn-secondary btn-sm"
                  >
                    Add
                  </Link>
                </div>
              ) : null
            }
          >
            {deal.project ? (
              <li className="py-2 text-sm">
                <Link
                  href={`/projects/${deal.project.id}`}
                  className="text-ink-900 underline"
                >
                  {deal.project.name}
                </Link>
                <p className="text-xs text-ink-500">
                  {deal.project.status}
                  {/* The same figure as the Hours line above it. Rounding
                      to whole hours here read 13 where the strip read 12.5,
                      and two numbers for one fact is how people stop
                      believing either. */}
                  {projectLogged !== null
                    ? ` · ${hoursLabel(projectLogged)} hours logged${shared ? " on the project" : ""}`
                    : ""}
                </p>
                {shared ? (
                  <p className="mt-1 text-xs text-ink-500">
                    Also on this project:{" "}
                    {siblings.map((s, i) => (
                      <span key={s.id}>
                        {i > 0 ? ", " : ""}
                        <Link href={`/crm/deals/${s.id}`} className="underline">
                          {s.name}
                        </Link>
                      </span>
                    ))}
                  </p>
                ) : null}
              </li>
            ) : null}
          </Related>

          <DealFiles
            dealId={deal.id}
            files={deal.files.map((f) => ({
              id: f.id,
              name: f.name,
              mimeType: f.mimeType,
              size: f.size,
              uploadedBy: f.uploadedBy?.name ?? null,
              uploadedAt: formatMedium(f.uploadedAt),
            }))}
          />
        </div>
      </div>
    </div>
  );
}
