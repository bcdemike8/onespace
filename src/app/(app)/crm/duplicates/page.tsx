import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatMedium } from "@/lib/dates";
import { ACCOUNT_LABEL } from "@/lib/crm/view";
import {
  MERGE_FORM,
  SOURCE_LABEL,
  asGroupFilter,
  findDuplicates,
  type DupGroup,
  type GroupFilter,
  type Source,
} from "@/lib/crm/duplicates";
import { lastAccountsExport, loadDupAccounts } from "@/lib/crm/duplicates-data";
import { movedSummary, type Moved } from "@/lib/crm/merge";
import { MergeBar, UndoMerge } from "@/components/crm/MergeBar";
import { EmptyState, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

const PAGE = "/crm/duplicates";

const TABS: { key: GroupFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "ready", label: "Ready to merge" },
  { key: "partly", label: "Partly ready" },
  { key: "salesforce", label: "Merge in Salesforce first" },
];

const SOURCE_CHIP: Record<Source, string> = {
  onespace: "chip bg-ink-100 text-ink-700",
  salesforce: "chip bg-brand-50 text-brand-700",
  gone: "chip bg-warn-50 text-warn-700",
};

/**
 * Accounts that look like the same company, for working through by hand or
 * merging in bulk.
 *
 * Each group says which account to keep and, for every other account,
 * whether it can be merged here now or has to be merged in Salesforce first.
 * The difference is the Salesforce import: it finds accounts by their
 * Salesforce id, so merging away an account Salesforce still has is undone
 * - badly - by the next import. See lib/crm/duplicates.ts.
 */
export default async function DuplicatesPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>;
}) {
  await requireAdmin();
  const filter = asGroupFilter((await searchParams).show);

  const [accounts, lastExport, merges] = await Promise.all([
    loadDupAccounts(),
    lastAccountsExport(),
    db.clientMerge.findMany({ orderBy: { createdAt: "desc" }, take: 25 }),
  ]);
  const groups = findDuplicates(accounts, lastExport);
  const counts = {
    all: groups.length,
    ready: groups.filter((g) => g.status === "ready").length,
    partly: groups.filter((g) => g.status === "partly").length,
    salesforce: groups.filter((g) => g.status === "salesforce").length,
  };
  const shown = filter === "all" ? groups : groups.filter((g) => g.status === filter);
  const csv = filter === "all" ? `${PAGE}/csv` : `${PAGE}/csv?show=${filter}`;

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        eyebrow="Report"
        title="Possible duplicate accounts"
        subtitle={
          <>
            {counts.all.toLocaleString()} {counts.all === 1 ? "group" : "groups"} of accounts
            sharing a name, website or email domain ·{" "}
            <Link href="/crm" className="underline">
              back to Accounts
            </Link>
          </>
        }
        actions={
          <a href={csv} className="btn-secondary btn-sm">
            Download CSV
          </a>
        }
      />

      <div className="card mb-4 space-y-2 p-4 text-sm leading-relaxed text-ink-700">
        <p>
          <strong className="font-medium">Ready to merge</strong> means every other account in
          the group is either one typed into OneSpace or one Salesforce no longer has. Merging
          those here is safe: no Salesforce import will bring them back.
        </p>
        <p>
          <strong className="font-medium">Merge in Salesforce first</strong> means two accounts
          Salesforce still has. Merge them in Salesforce during the clean-up, then re-import.
          Their contacts and deals move across by themselves, the leftover account shows here
          as <span className={SOURCE_CHIP.gone}>{SOURCE_LABEL.gone}</span>, and it can then be
          merged to bring its projects and email across.
        </p>
        <p className="text-ink-500">
          {lastExport ? (
            <>
              Judged against the Salesforce accounts export imported on{" "}
              {formatMedium(lastExport)}.
            </>
          ) : (
            <>
              No whole Salesforce accounts export has been imported since this report was
              added, so every Salesforce account counts as still in Salesforce. Run the
              Accounts step of the{" "}
              <Link href="/crm/import" className="underline">
                Salesforce import
              </Link>{" "}
              after the clean-up to update this.
            </>
          )}{" "}
          Grouping is by name and website, so check each group before merging: two different
          companies can share a name.
        </p>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.key === "all" ? PAGE : `${PAGE}?show=${t.key}`}
            aria-current={filter === t.key ? "true" : undefined}
            className={filter === t.key ? "btn-secondary btn-sm" : "btn-ghost btn-sm"}
          >
            {t.label} · {counts[t.key]}
          </Link>
        ))}
      </div>

      <MergeBar />

      {shown.length === 0 ? (
        <EmptyState
          title={groups.length === 0 ? "No likely duplicates" : "Nothing in this view"}
          body={
            groups.length === 0
              ? "No two accounts share a name, website or email domain."
              : "Pick another tab above."
          }
        />
      ) : (
        <div className="space-y-3">
          {shown.map((g) => (
            <Group key={g.key} group={g} />
          ))}
        </div>
      )}

      {merges.length > 0 ? (
        <section className="mt-8">
          <h2 className="mb-1 text-sm font-medium text-ink-900">Recent merges</h2>
          <p className="mb-3 text-sm text-ink-500">
            Undo puts the merged account back with what was moved off it. Anything added to the
            kept account since stays where it is.
          </p>
          <div className="card divide-y divide-ink-100 p-0 text-sm">
            {merges.map((m) => (
              <div key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
                <span className={m.undoneAt ? "text-ink-400 line-through" : "text-ink-900"}>
                  {m.mergedName} → {m.keptName}
                </span>
                <span className="text-xs text-ink-500">
                  {movedSummary(m.moved as unknown as Moved)} · {m.mergedByName ?? "someone"} ·{" "}
                  {formatMedium(m.createdAt)}
                  {m.mergedSfdcId ? ` · Salesforce ${m.mergedSfdcId}` : ""}
                </span>
                <span className="ml-auto">
                  {m.undoneAt ? (
                    <span className="text-xs text-ink-500">Undone {formatMedium(m.undoneAt)}</span>
                  ) : (
                    <UndoMerge id={m.id} />
                  )}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function Group({ group }: { group: DupGroup }) {
  const head = "px-3 py-2 text-xs font-medium whitespace-nowrap text-ink-600";
  const num = "px-3 py-2 text-right tabular-nums text-ink-600";
  const status = {
    ready: <span className="chip bg-good-50 text-good-700">Ready to merge</span>,
    partly: <span className="chip bg-warn-50 text-warn-700">Partly ready</span>,
    salesforce: <span className="chip bg-ink-100 text-ink-600">Merge in Salesforce first</span>,
  }[group.status];

  return (
    <div className="card overflow-hidden p-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-200 px-3 py-2">
        {status}
        <span className="text-xs text-ink-500">{group.reasons.join(" · ")}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[52rem] text-sm">
          <thead>
            <tr className="border-b border-ink-100">
              <th scope="col" className={`${head} w-12 text-center`}>Keep</th>
              <th scope="col" className={`${head} w-14 text-center`}>Merge</th>
              <th scope="col" className={`${head} text-left`}>Account</th>
              <th scope="col" className={`${head} text-left`}>Source</th>
              <th scope="col" className={`${head} text-left`}>Type</th>
              <th scope="col" className={`${head} text-right`}>Projects</th>
              <th scope="col" className={`${head} text-right`}>Deals</th>
              <th scope="col" className={`${head} text-right`}>Contacts</th>
              <th scope="col" className={`${head} text-right`}>Email</th>
            </tr>
          </thead>
          <tbody>
            {group.members.map((m) => (
              <tr key={m.id} className="border-b border-ink-100/70 last:border-0">
                <td className="px-3 py-2 text-center">
                  <input
                    type="radio"
                    name={`keep.${group.key}`}
                    value={m.id}
                    form={MERGE_FORM}
                    defaultChecked={m.status === "keep"}
                    aria-label={`Keep ${m.name}`}
                    className="h-4 w-4 border-ink-300 text-brand-600"
                  />
                </td>
                <td className="px-3 py-2 text-center">
                  {m.source === "salesforce" ? (
                    <span className="text-xs text-ink-400" title={m.blocker ?? undefined}>
                      —
                    </span>
                  ) : (
                    <input
                      type="checkbox"
                      name="merge"
                      value={`${group.key}|${m.id}`}
                      form={MERGE_FORM}
                      data-ready={m.status === "merge" ? "1" : undefined}
                      disabled={m.status === "keep"}
                      aria-label={`Merge ${m.name}`}
                      className="h-4 w-4 rounded border-ink-300 text-brand-600"
                    />
                  )}
                </td>
                <td className="px-3 py-2">
                  <Link href={`/crm/${m.id}`} className="text-ink-900 underline">
                    {m.name}
                  </Link>
                  {m.archived ? (
                    <span className="chip ml-2 bg-ink-100 text-ink-500">Archived</span>
                  ) : null}
                  {m.website ? <span className="block text-xs text-ink-500">{m.website}</span> : null}
                  {m.blocker ? (
                    <span className="block text-xs text-warn-700">{m.blocker}</span>
                  ) : null}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  <span className={SOURCE_CHIP[m.source]}>{SOURCE_LABEL[m.source]}</span>
                  {m.sfdcId ? (
                    <span className="block font-mono text-[11px] text-ink-400">{m.sfdcId}</span>
                  ) : null}
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-ink-600">
                  {ACCOUNT_LABEL[m.accountType]}
                </td>
                <td className={num}>{m.counts.projects}</td>
                <td className={num}>{m.counts.deals}</td>
                <td className={num}>{m.counts.contacts}</td>
                <td className={num}>{m.counts.mail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
