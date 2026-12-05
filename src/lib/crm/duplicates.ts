import type { AccountType } from "@prisma/client";
import { ACCOUNT_LABEL } from "@/lib/crm/view";

/**
 * Accounts that are probably the same company, and whether each one can be
 * merged in OneSpace yet.
 *
 * Pure, so the matching and the safety rule are tested without a database.
 * The page, the CSV and the merge action all go through here, so the three
 * cannot disagree about what is safe.
 *
 * The safety rule is the point of the whole report. The Salesforce import
 * finds accounts by their Salesforce id, and every re-run points contacts
 * and deals back at the account Salesforce says they belong to. So an
 * account Salesforce still has must not be merged away here: the next
 * import would recreate it and move its deals back onto the copy, leaving
 * the deals on one account and the projects on the other. Those are merged
 * in Salesforce first. Everything else - a client typed in by hand, or a
 * Salesforce account the latest export no longer contains - can go now.
 */

export interface DupAccount {
  id: string;
  name: string;
  legalName: string | null;
  website: string | null;
  accountType: AccountType;
  sfdcId: string | null;
  /// When the account import last saw it. See `inSalesforce`.
  sfdcSeenAt: Date | null;
  archived: boolean;
  createdAt: Date;
  /// Email domains attached on the Clients page.
  domains: string[];
  counts: {
    projects: number;
    deals: number;
    contacts: number;
    mail: number;
  };
}

/**
 * Where an account stands against Salesforce.
 *
 *   onespace    typed into OneSpace, never in Salesforce
 *   salesforce  in the latest export, or there is no export to judge by
 *   gone        has a Salesforce id the latest whole export didn't contain:
 *               merged away or deleted there
 */
export type Source = "onespace" | "salesforce" | "gone";

export function sourceOf(a: Pick<DupAccount, "sfdcId" | "sfdcSeenAt">, lastExport: Date | null): Source {
  if (!a.sfdcId) return "onespace";
  if (!lastExport) return "salesforce";
  return a.sfdcSeenAt && a.sfdcSeenAt >= lastExport ? "salesforce" : "gone";
}

/** What happens to one account in a group. */
export type MemberStatus = "keep" | "merge" | "salesforce";

export interface DupMember extends DupAccount {
  source: Source;
  status: MemberStatus;
  /// Why it can't be merged into the suggested account, when it can't.
  blocker: string | null;
}

export type GroupStatus = "ready" | "partly" | "salesforce";

export interface DupGroup {
  /// Stable however the group is sorted: its lowest account id.
  key: string;
  /// Why these were grouped, in words.
  reasons: string[];
  /// The suggested account to keep first.
  members: DupMember[];
  keep: string;
  status: GroupStatus;
}

/**
 * The id of the merge form on the report. Here rather than in the client
 * component, because a constant exported from a "use client" file reaches
 * the server as a reference, not a string.
 */
export const MERGE_FORM = "merge-accounts";

// ------------------------------------------------------------------ matching

/**
 * Words that say what kind of company it is rather than which one. "Acme",
 * "Acme, Inc." and "The Acme Company" are the same business.
 */
const LEGAL_WORDS = new Set([
  "inc",
  "incorporated",
  "llc",
  "llp",
  "lp",
  "ltd",
  "limited",
  "corp",
  "corporation",
  "co",
  "company",
  "plc",
  "gmbh",
  "ag",
  "sa",
  "sas",
  "srl",
  "bv",
  "nv",
  "pty",
  "pvt",
  "oy",
  "ab",
  "as",
]);

/**
 * A company name reduced to what tells it apart.
 *
 * "FactoryFix, LLC", "Factory Fix" and "factoryfix.io" all become
 * "factoryfix". Spaces go entirely, because the duplicates people actually
 * make are "Factory Fix" against "FactoryFix". The " (2)" the import adds to
 * a second account of the same name goes too: that pair is exactly what this
 * report is for. Under three characters is too short to mean anything.
 */
export function nameKey(name: string): string | null {
  let s = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s*\(\d+\)\s*$/, "")
    .replace(/&/g, " and ")
    .replace(/\.(com|io|ai|co|net|org|app)\b/g, " ");

  const words = s.split(/[^a-z0-9]+/).filter(Boolean);
  if (words[0] === "the" && words.length > 1) words.shift();
  while (words.length > 1 && LEGAL_WORDS.has(words[words.length - 1])) words.pop();

  s = words.join("");
  return s.length >= 3 ? s : null;
}

/**
 * Hosts that are somebody else's website rather than the company's own, and
 * would group every account that pasted a LinkedIn page into the field.
 */
const NOT_A_COMPANY_SITE = new Set([
  "linkedin.com",
  "facebook.com",
  "twitter.com",
  "x.com",
  "instagram.com",
  "google.com",
  "gmail.com",
  "outlook.com",
  "yahoo.com",
  "hotmail.com",
  "icloud.com",
  "crunchbase.com",
  "angel.co",
  "wellfound.com",
  "bit.ly",
  "salesforce.com",
  "force.com",
  "notion.site",
  "wixsite.com",
  "squarespace.com",
  "godaddysites.com",
]);

/** "https://www.Acme.com/about" → "acme.com". Null for anything that isn't a site. */
export function siteKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const host = value
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^www\d?\./, "")
    .split(/[/?#:\s]/)[0]
    .replace(/\.$/, "");
  if (!host.includes(".") || !/^[a-z0-9.-]+$/.test(host)) return null;
  if (NOT_A_COMPANY_SITE.has(host)) return null;
  for (const generic of NOT_A_COMPANY_SITE) if (host.endsWith(`.${generic}`)) return null;
  return host;
}

// ------------------------------------------------------------------ deciding

const activity = (a: DupAccount) =>
  a.counts.projects + a.counts.deals + a.counts.contacts + a.counts.mail;

/**
 * Which to keep, best first.
 *
 * An account Salesforce still has, because it is the one every re-import
 * will keep writing to. Then one that isn't archived, then the one with the
 * most attached to it, then the older.
 */
function rank(a: DupMember, b: DupMember): number {
  const sf = (m: DupMember) => (m.source === "salesforce" ? 0 : m.source === "onespace" ? 1 : 2);
  return (
    sf(a) - sf(b) ||
    Number(a.archived) - Number(b.archived) ||
    activity(b) - activity(a) ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    a.name.localeCompare(b.name)
  );
}

/**
 * Why merging `merged` into `kept` isn't allowed, or null when it is.
 *
 * Used for the suggestion on the page and again by the action, against the
 * database as it is when the button is pressed.
 */
export function mergeBlocker(
  kept: Pick<DupAccount, "id" | "name"> & { source: Source },
  merged: Pick<DupAccount, "id" | "name"> & { source: Source },
): string | null {
  if (kept.id === merged.id) return `${merged.name} can't be merged into itself.`;
  if (merged.source === "salesforce") {
    return `${merged.name} is still in Salesforce. Merge it there first and re-import; a merge here would be undone by the next import.`;
  }
  if (kept.source === "gone") {
    return `${kept.name} is no longer in Salesforce, so it isn't the one to keep. Keep the account Salesforce merged it into.`;
  }
  return null;
}

/**
 * Group the accounts that share a name or a website, and say what can be
 * done with each group.
 *
 * Two accounts are grouped when their names reduce to the same thing (see
 * nameKey) or they share a website or an email domain. Grouping is
 * transitive: if A shares a name with B and B shares a site with C, all
 * three are one group, because merging any two of them raises the third.
 */
export function findDuplicates(accounts: DupAccount[], lastExport: Date | null): DupGroup[] {
  // Union-find over account indexes.
  const parent = accounts.map((_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };

  /** key → indexes of the accounts carrying it. */
  const byKey = new Map<string, number[]>();
  accounts.forEach((a, i) => {
    const keys = new Set<string>();
    for (const n of [a.name, a.legalName]) {
      const k = n ? nameKey(n) : null;
      if (k) keys.add(`name:${k}`);
    }
    for (const d of [a.website, ...a.domains]) {
      const k = siteKey(d);
      if (k) keys.add(`site:${k}`);
    }
    for (const k of keys) {
      const list = byKey.get(k);
      if (list) list.push(i);
      else byKey.set(k, [i]);
    }
  });

  for (const list of byKey.values()) {
    for (const i of list.slice(1)) parent[root(i)] = root(list[0]);
  }

  const groups = new Map<number, number[]>();
  accounts.forEach((_, i) => {
    const r = root(i);
    const g = groups.get(r);
    if (g) g.push(i);
    else groups.set(r, [i]);
  });

  const out: DupGroup[] = [];
  for (const indexes of groups.values()) {
    if (indexes.length < 2) continue;
    const inGroup = new Set(indexes);

    const reasons: string[] = [];
    for (const [k, list] of byKey) {
      const shared = list.filter((i) => inGroup.has(i));
      if (shared.length < 2) continue;
      const [kind, value] = [k.slice(0, 4), k.slice(5)];
      reasons.push(
        kind === "name"
          ? `Same name: ${[...new Set(shared.map((i) => accounts[i].name))].join(" · ")}`
          : `Same website or email domain: ${value}`,
      );
    }

    const members: DupMember[] = indexes
      .map((i) => ({
        ...accounts[i],
        source: sourceOf(accounts[i], lastExport),
        status: "merge" as MemberStatus,
        blocker: null as string | null,
      }))
      .sort(rank);

    const kept = members[0];
    kept.status = "keep";
    for (const m of members.slice(1)) {
      m.blocker = mergeBlocker(kept, m);
      m.status = m.blocker ? "salesforce" : "merge";
    }

    const others = members.slice(1);
    const mergeable = others.filter((m) => m.status === "merge").length;
    out.push({
      key: [...members.map((m) => m.id)].sort()[0],
      reasons: reasons.sort(),
      members,
      keep: kept.id,
      status: mergeable === others.length ? "ready" : mergeable === 0 ? "salesforce" : "partly",
    });
  }

  // Groups that can be cleared now first, then by name.
  const order: Record<GroupStatus, number> = { ready: 0, partly: 1, salesforce: 2 };
  return out.sort(
    (a, b) =>
      order[a.status] - order[b.status] ||
      a.members[0].name.localeCompare(b.members[0].name),
  );
}

export type GroupFilter = "all" | GroupStatus;

export const asGroupFilter = (v: string | undefined): GroupFilter =>
  v === "ready" || v === "partly" || v === "salesforce" ? v : "all";

// ----------------------------------------------------------------------- CSV

const cell = (v: string | number | null | undefined) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const SOURCE_LABEL: Record<Source, string> = {
  onespace: "OneSpace only",
  salesforce: "In Salesforce",
  gone: "No longer in Salesforce",
};

const STATUS_LABEL: Record<MemberStatus, string> = {
  keep: "Keep",
  merge: "Can merge in OneSpace now",
  salesforce: "Merge in Salesforce first",
};

/**
 * One row per account, grouped, for working through in a spreadsheet or
 * alongside Salesforce. The Salesforce id is there so each one can be found
 * in Salesforce's own merge screen.
 */
export function duplicatesCsv(groups: DupGroup[]): string {
  const head = [
    "Group",
    "Account",
    "Suggested action",
    "Source",
    "Salesforce id",
    "Account type",
    "Website",
    "Archived",
    "Projects",
    "Deals",
    "Contacts",
    "Email threads",
    "Why grouped",
  ];
  const lines = [head.join(",")];
  groups.forEach((g, n) => {
    for (const m of g.members) {
      lines.push(
        [
          n + 1,
          m.name,
          STATUS_LABEL[m.status],
          SOURCE_LABEL[m.source],
          m.sfdcId,
          ACCOUNT_LABEL[m.accountType],
          m.website,
          m.archived ? "Yes" : "",
          m.counts.projects,
          m.counts.deals,
          m.counts.contacts,
          m.counts.mail,
          g.reasons.join("; "),
        ]
          .map(cell)
          .join(","),
      );
    }
  });
  return lines.join("\r\n") + "\r\n";
}

export { SOURCE_LABEL, STATUS_LABEL };
