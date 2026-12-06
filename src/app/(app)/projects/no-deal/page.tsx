import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { formatMedium, toISODate, today } from "@/lib/dates";
import { formatHours, formatMoney } from "@/lib/format";
import { EmptyState, PageHeader } from "@/components/ui";
import { ProjectDealLink } from "../[id]/ProjectDealLink";
import {
  loadPickerData,
  loadProjectsWithoutDeal,
} from "@/lib/projects-without-deal-data";
import {
  BILLING_FILTERS,
  BILLING_LABEL,
  COLUMNS,
  STATUS_FILTERS,
  STATUS_LABEL,
  asBillingFilter,
  asDirection,
  asSortKey,
  asStatusFilter,
  byOwner,
  ownerChoices,
  sortProjects,
  summarize,
  type NoDealProject,
  type SortKey,
} from "@/lib/projects-without-deal";

export const dynamic = "force-dynamic";

/**
 * Projects with no deal linked.
 *
 * Work being delivered that nothing in the CRM says was sold - a missed
 * deal, a deal on the wrong project, or a project that should have been
 * non-billable. Each row has the same "Link a deal" picker as the project's
 * own page, so fixing one is a click, and a linked project drops off.
 */
export default async function ProjectsWithoutDealPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireUser();
  const params = await searchParams;

  const status = asStatusFilter(params.status);
  const billing = asBillingFilter(params.billing);
  const sort = asSortKey(params.sort);
  const dir = asDirection(params.dir, sort);

  const loaded = await loadProjectsWithoutDeal({ status, billing, q: params.q });
  const rows = sortProjects(byOwner(loaded, params.owner), sort, dir);
  const summary = summarize(rows);
  const picker = await loadPickerData(rows);
  const todayIso = toISODate(today());

  const page = "/projects/no-deal";
  const keep: Record<string, string | undefined> = {
    status: params.status,
    billing: params.billing,
    owner: params.owner,
    q: params.q,
    sort: params.sort,
    dir: params.dir,
  };
  const href = (base: string, changes: Record<string, string | null> = {}) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...keep, ...changes })) if (v) next.set(k, v);
    const q = next.toString();
    return q ? `${base}?${q}` : base;
  };
  const sortHref = (key: SortKey) => {
    const column = COLUMNS.find((c) => c.key === key)!;
    const nextDir = sort === key ? (dir === "asc" ? "desc" : "asc") : column.first;
    return href(page, { sort: key, dir: nextDir });
  };

  const filtered = status !== "open" || billing !== "billable" || params.owner || params.q;

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        eyebrow="Report"
        title="Projects without a deal"
        subtitle={
          <>
            {STATUS_FILTERS.find((s) => s.value === status)!.label} ·{" "}
            {BILLING_FILTERS.find((b) => b.value === billing)!.label} ·{" "}
            <Link href="/projects" className="underline">
              back to Projects
            </Link>
          </>
        }
        actions={
          <a href={href(`${page}/csv`)} className="btn-secondary btn-sm">
            Download CSV
          </a>
        }
      />

      {/* ------------------------------------------------------------ figures */}
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Figure label="Projects without a deal" value={summary.count.toLocaleString()} />
        <Figure
          label="Hours logged to them"
          value={formatHours(summary.loggedMinutes)}
          note="Work done with nothing sold behind it"
        />
        <Figure
          label="Worked in the last 30 days"
          value={summary.recentlyWorked.toLocaleString()}
          note="Still being worked, so most worth fixing"
          warn={summary.recentlyWorked > 0}
        />
        <Figure
          label="No account either"
          value={summary.noAccount.toLocaleString()}
          note="Linking a deal fills the account in too"
        />
      </div>

      {/* ------------------------------------------------------------ filters */}
      <form action={page} className="card mb-4 flex flex-wrap items-end gap-3 p-4">
        {params.sort ? <input type="hidden" name="sort" value={params.sort} /> : null}
        {params.dir ? <input type="hidden" name="dir" value={params.dir} /> : null}
        <Field label="Search">
          <input
            name="q"
            defaultValue={params.q ?? ""}
            className="input"
            placeholder="Project, code or account"
          />
        </Field>
        <Field label="Status">
          <select name="status" defaultValue={status === "open" ? "" : status} className="input">
            {STATUS_FILTERS.map((s) => (
              <option key={s.value} value={s.value === "open" ? "" : s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Billing">
          <select
            name="billing"
            defaultValue={billing === "billable" ? "" : billing}
            className="input"
          >
            {BILLING_FILTERS.map((b) => (
              <option key={b.value} value={b.value === "billable" ? "" : b.value}>
                {b.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Owner">
          <select name="owner" defaultValue={params.owner ?? ""} className="input">
            <option value="">Anyone</option>
            {ownerChoices(loaded).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className="btn-secondary">
          Apply
        </button>
        {filtered ? (
          <Link href={page} className="btn-ghost btn-sm">
            Clear filters
          </Link>
        ) : null}
      </form>

      {rows.length === 0 ? (
        <EmptyState
          title="Every project here has a deal"
          body={
            filtered
              ? "Nothing matches these filters. Clear them to look wider."
              : "Every active and on-hold billable project has a deal linked."
          }
        />
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full min-w-[64rem] text-sm">
            <thead>
              <tr className="border-b border-ink-200">
                {COLUMNS.map((c) => {
                  const on = sort === c.key;
                  const header = (
                    <th
                      key={c.key}
                      scope="col"
                      aria-sort={on ? (dir === "asc" ? "ascending" : "descending") : "none"}
                      className={`px-3 py-2 text-xs font-medium whitespace-nowrap ${
                        c.align === "right" ? "text-right" : "text-left"
                      }`}
                    >
                      <Link
                        href={sortHref(c.key)}
                        className={`inline-flex items-center gap-1 hover:text-ink-900 ${
                          on ? "text-ink-900" : "text-ink-600"
                        }`}
                      >
                        {c.label}
                        <span aria-hidden className={on ? "text-brand-600" : "text-ink-300"}>
                          {on ? (dir === "asc" ? "▲" : "▼") : "↕"}
                        </span>
                      </Link>
                    </th>
                  );
                  // Status and billing sit between Owner and Started; they
                  // aren't worth sorting on with only a few values each.
                  return c.key === "started"
                    ? [
                        <th key="status" scope="col" className="px-3 py-2 text-left text-xs font-medium text-ink-600">
                          Status
                        </th>,
                        <th key="billing" scope="col" className="px-3 py-2 text-left text-xs font-medium text-ink-600">
                          Billing
                        </th>,
                        header,
                      ]
                    : header;
                })}
                <th scope="col" className="px-3 py-2 text-left text-xs font-medium text-ink-600">
                  Deal
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <Row
                  key={p.id}
                  p={p}
                  deals={p.clientId ? (picker.byClient.get(p.clientId) ?? []) : picker.recent}
                  elsewhere={p.clientId ? (picker.elsewhere.get(p.clientId) ?? []) : []}
                  todayIso={todayIso}
                />
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-ink-300 font-medium">
                <td colSpan={6} className="px-3 py-2 text-ink-900">
                  {rows.length.toLocaleString()} {rows.length === 1 ? "project" : "projects"}
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-ink-900">
                  {formatHours(summary.loggedMinutes)}
                </td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

function Row({
  p,
  deals,
  elsewhere,
  todayIso,
}: {
  p: NoDealProject;
  deals: Parameters<typeof ProjectDealLink>[0]["deals"];
  elsewhere: Parameters<typeof ProjectDealLink>[0]["elsewhere"];
  todayIso: string;
}) {
  const budget =
    p.budgetCents !== null
      ? formatMoney(p.budgetCents)
      : p.budgetHours !== null
        ? `${p.budgetHours} h`
        : null;
  return (
    <tr className="border-b border-ink-100/70 hover:bg-ink-50/50">
      <td className="px-3 py-2">
        <Link href={`/projects/${p.id}`} className="text-ink-900 underline">
          {p.name}
        </Link>
        {p.code || budget ? (
          <span className="block text-xs text-ink-500">
            {[p.code, budget ? `Budget ${budget}` : null].filter(Boolean).join(" · ")}
          </span>
        ) : null}
      </td>
      <td className="px-3 py-2">
        {p.clientId ? (
          <Link href={`/crm/${p.clientId}`} className="text-ink-700 underline">
            {p.clientName}
          </Link>
        ) : (
          <span className="text-ink-400">None</span>
        )}
        {p.partnerName ? (
          <span className="block text-xs text-ink-500">via {p.partnerName}</span>
        ) : null}
      </td>
      <td className="px-3 py-2 whitespace-nowrap text-ink-600">{p.ownerName ?? "—"}</td>
      <td className="px-3 py-2 whitespace-nowrap text-ink-600">{STATUS_LABEL[p.status]}</td>
      <td className="px-3 py-2 whitespace-nowrap text-ink-600">{BILLING_LABEL[p.billingType]}</td>
      <td className="px-3 py-2 whitespace-nowrap text-ink-600">
        {p.startDate ? formatMedium(p.startDate) : "—"}
      </td>
      <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap text-ink-900">
        {p.loggedMinutes ? formatHours(p.loggedMinutes) : "—"}
        {p.lastLoggedOn ? (
          <span className="block text-xs text-ink-500">last {formatMedium(p.lastLoggedOn)}</span>
        ) : null}
      </td>
      <td className="px-3 py-2 whitespace-nowrap text-ink-600">{formatMedium(p.createdAt)}</td>
      <td className="px-3 py-2 whitespace-nowrap">
        <ProjectDealLink
          projectId={p.id}
          clientId={p.clientId}
          clientName={p.clientName}
          linked={[]}
          deals={deals}
          elsewhere={elsewhere}
          today={todayIso}
          separator={false}
        />
      </td>
    </tr>
  );
}

function Figure({
  label,
  value,
  note,
  warn = false,
}: {
  label: string;
  value: string;
  note?: string;
  warn?: boolean;
}) {
  return (
    <div className="card p-4">
      <p className="text-xs text-ink-500">{label}</p>
      <p
        className={`mt-1 text-2xl font-semibold tabular-nums ${
          warn ? "text-warn-700" : "text-ink-900"
        }`}
      >
        {value}
      </p>
      {note ? <p className="mt-1 text-xs text-ink-500">{note}</p> : null}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <span className="label">{label}</span>
      {children}
    </div>
  );
}
