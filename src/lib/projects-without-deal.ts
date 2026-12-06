import type { BillingType, ProjectStatus } from "@prisma/client";

/**
 * Projects with no deal linked: work being delivered that nothing in the CRM
 * says was sold.
 *
 * Pure: which projects count, how they sort and how they read as a CSV. The
 * query lives in projects-without-deal-data.ts and the page in
 * /projects/no-deal, so these rules can be tested without a database.
 *
 * The defaults, as agreed:
 *
 *  - Active and On hold only. A completed or archived project with no deal
 *    is history; a live one is a question somebody can still answer. The
 *    status filter widens it.
 *  - Non-billable projects are left out. Internal work, training and
 *    goodwill are never sold, so they never have a deal, and listing them
 *    would bury the ones that should. The billing filter brings them back.
 *  - Most hours logged first. A project with forty hours on it and nothing
 *    sold is a bigger problem than one opened yesterday.
 */

// ------------------------------------------------------------------ filters

export type StatusFilter = "open" | ProjectStatus | "all";

export const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "open", label: "Active and On hold" },
  { value: "ACTIVE", label: "Active" },
  { value: "ON_HOLD", label: "On hold" },
  { value: "COMPLETED", label: "Completed" },
  { value: "ARCHIVED", label: "Archived" },
  { value: "all", label: "Any status" },
];

export const asStatusFilter = (v: string | undefined): StatusFilter =>
  STATUS_FILTERS.some((s) => s.value === v) ? (v as StatusFilter) : "open";

export function statusIn(f: StatusFilter): ProjectStatus[] | null {
  if (f === "all") return null;
  if (f === "open") return ["ACTIVE", "ON_HOLD"];
  return [f];
}

export type BillingFilter = "billable" | BillingType | "all";

export const BILLING_FILTERS: { value: BillingFilter; label: string }[] = [
  { value: "billable", label: "Hourly and Fixed fee" },
  { value: "HOURLY", label: "Hourly" },
  { value: "FIXED_FEE", label: "Fixed fee" },
  { value: "NON_BILLABLE", label: "Non-billable" },
  { value: "all", label: "Any billing" },
];

export const asBillingFilter = (v: string | undefined): BillingFilter =>
  BILLING_FILTERS.some((b) => b.value === v) ? (v as BillingFilter) : "billable";

export function billingIn(f: BillingFilter): BillingType[] | null {
  if (f === "all") return null;
  if (f === "billable") return ["HOURLY", "FIXED_FEE"];
  return [f];
}

// --------------------------------------------------------------------- rows

export interface NoDealProject {
  id: string;
  name: string;
  code: string | null;
  clientId: string | null;
  clientName: string | null;
  partnerName: string | null;
  ownerId: string | null;
  ownerName: string | null;
  status: ProjectStatus;
  billingType: BillingType;
  startDate: Date | null;
  dueDate: Date | null;
  createdAt: Date;
  budgetHours: number | null;
  budgetCents: number | null;
  /** Everything logged to it, ever. */
  loggedMinutes: number;
  /** The most recent day anybody logged time to it. */
  lastLoggedOn: Date | null;
}

export const STATUS_LABEL: Record<ProjectStatus, string> = {
  ACTIVE: "Active",
  ON_HOLD: "On hold",
  COMPLETED: "Completed",
  ARCHIVED: "Archived",
};

export const BILLING_LABEL: Record<BillingType, string> = {
  HOURLY: "Hourly",
  FIXED_FEE: "Fixed fee",
  NON_BILLABLE: "Non-billable",
};

// --------------------------------------------------------------------- sort

export type SortKey = "project" | "account" | "owner" | "started" | "logged" | "created";
export type Direction = "asc" | "desc";

export const COLUMNS: { key: SortKey; label: string; first: Direction; align?: "right" }[] = [
  { key: "project", label: "Project", first: "asc" },
  { key: "account", label: "Account", first: "asc" },
  { key: "owner", label: "Owner", first: "asc" },
  { key: "started", label: "Started", first: "asc" },
  { key: "logged", label: "Hours logged", first: "desc", align: "right" },
  { key: "created", label: "Created", first: "asc" },
];

export const asSortKey = (v: string | undefined): SortKey =>
  COLUMNS.some((c) => c.key === v) ? (v as SortKey) : "logged";

export const asDirection = (v: string | undefined, key: SortKey): Direction =>
  v === "asc" || v === "desc" ? v : COLUMNS.find((c) => c.key === key)!.first;

function sortValue(p: NoDealProject, key: SortKey): string | number | null {
  switch (key) {
    case "project":
      return p.name.toLowerCase();
    case "account":
      return p.clientName?.toLowerCase() ?? null;
    case "owner":
      return p.ownerName?.toLowerCase() ?? null;
    case "started":
      return p.startDate?.getTime() ?? null;
    case "logged":
      return p.loggedMinutes;
    case "created":
      return p.createdAt.getTime();
  }
}

/**
 * Sorted, blanks last whichever way, ties broken by the oldest project then
 * the name - so the order never reshuffles on refresh.
 */
export function sortProjects(
  rows: NoDealProject[],
  key: SortKey,
  dir: Direction,
): NoDealProject[] {
  const sign = dir === "asc" ? 1 : -1;
  const tie = (a: NoDealProject, b: NoDealProject) =>
    a.createdAt.getTime() - b.createdAt.getTime() || a.name.localeCompare(b.name);
  return [...rows].sort((a, b) => {
    const av = sortValue(a, key);
    const bv = sortValue(b, key);
    if (av === null && bv === null) return tie(a, b);
    if (av === null) return 1;
    if (bv === null) return -1;
    if (av < bv) return -sign;
    if (av > bv) return sign;
    return tie(a, b);
  });
}

// ------------------------------------------------------------------ summary

export interface Summary {
  count: number;
  loggedMinutes: number;
  /** How many had time logged in the last 30 days: still being worked. */
  recentlyWorked: number;
  /** How many have no account either - the picker can't narrow for these. */
  noAccount: number;
}

export function summarize(rows: NoDealProject[], today = new Date()): Summary {
  const since = today.getTime() - 30 * 86_400_000;
  return {
    count: rows.length,
    loggedMinutes: rows.reduce((s, p) => s + p.loggedMinutes, 0),
    recentlyWorked: rows.filter((p) => p.lastLoggedOn && p.lastLoggedOn.getTime() >= since)
      .length,
    noAccount: rows.filter((p) => !p.clientId).length,
  };
}

/** The distinct owners in the rows, for the filter. "none" is unowned. */
export function ownerChoices(rows: NoDealProject[]): { value: string; label: string }[] {
  const seen = new Map<string, string>();
  let unowned = false;
  for (const p of rows) {
    if (p.ownerId && p.ownerName) seen.set(p.ownerId, p.ownerName);
    else unowned = true;
  }
  const out = [...seen].map(([value, label]) => ({ value, label }));
  out.sort((a, b) => a.label.localeCompare(b.label));
  if (unowned) out.push({ value: "none", label: "Nobody" });
  return out;
}

/** Narrow by owner, after loading, so the owner list stays whole. */
export function byOwner(rows: NoDealProject[], owner: string | undefined): NoDealProject[] {
  if (!owner) return rows;
  if (owner === "none") return rows.filter((p) => !p.ownerId);
  return rows.filter((p) => p.ownerId === owner);
}

// ---------------------------------------------------------------------- CSV

const csvCell = (v: string | number | null): string => {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const isoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");
const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;

export function toCsv(rows: NoDealProject[]): string {
  const header = [
    "Project",
    "Code",
    "Account",
    "Partner",
    "Owner",
    "Status",
    "Billing",
    "Start date",
    "Due date",
    "Budget hours",
    "Budget ($)",
    "Hours logged",
    "Last logged",
    "Created",
  ];
  const body = rows.map((p) => [
    p.name,
    p.code ?? "",
    p.clientName ?? "",
    p.partnerName ?? "",
    p.ownerName ?? "",
    STATUS_LABEL[p.status],
    BILLING_LABEL[p.billingType],
    isoDate(p.startDate),
    isoDate(p.dueDate),
    p.budgetHours ?? "",
    p.budgetCents === null ? "" : p.budgetCents / 100,
    hours(p.loggedMinutes),
    isoDate(p.lastLoggedOn),
    isoDate(p.createdAt),
  ]);
  return [header, ...body].map((r) => r.map(csvCell).join(",")).join("\r\n");
}
