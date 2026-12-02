/**
 * Editing a CRM record without losing anything nobody meant to change.
 *
 * Pure: form values and records in, a list of column changes out. No
 * database, so every rule here is tested directly (tests/crm-edit.test.ts).
 *
 * The rules, in the order they are applied to each field:
 *
 *   1. A field the edit form didn't render is never written. The form
 *      declares what it rendered in its baseline (the values it showed).
 *   2. A field whose submitted value equals what the form showed is
 *      unchanged, and is not written - even if the database now holds
 *      something else. That is what stops an edit to one field rewriting
 *      sixty others, and what keeps an inactive owner, an archived partner
 *      or a value outside today's dropdown exactly where it is.
 *   3. A relation that arrives empty or missing is unchanged. Clearing one
 *      takes the explicit CLEAR token, which only "— none —" submits.
 *   4. A checkbox is only read when the form says it rendered it, because an
 *      unticked box submits nothing at all and absence alone can't be told
 *      apart from a box that wasn't there.
 *   5. A field the user changed, which somebody else has also changed since
 *      the form was opened, is a conflict. Nothing is saved, and the reason
 *      is named - silently replacing their value with ours is the failure
 *      this exists to prevent.
 */

import {
  CLEAR,
  bool,
  date,
  dateValue,
  decimal,
  int,
  list,
  listValue,
  percent,
  text,
} from "@/lib/crm/form";

export type FieldKind =
  | "text"
  | "relation"
  | "int"
  | "decimal"
  | "percent"
  | "date"
  | "bool"
  | "list"
  | { choice: readonly string[] };

export interface FieldSpec {
  /** The form field name, which is also the column name. */
  name: string;
  /** How people know it, for messages. */
  label: string;
  kind: FieldKind;
}

/** The form field that carries the baseline, as JSON. */
export const BASELINE_FIELD = "__baseline";
/** Repeated once per checkbox the form rendered. */
export const PRESENT_FIELD = "__present";

type Value = string | number | boolean | Date | string[] | null;

const isChoice = (k: FieldKind): k is { choice: readonly string[] } =>
  typeof k === "object";

// ------------------------------------------------------------ encode/decode

/** A stored value as an edit form shows it. */
export function encodeField(spec: FieldSpec, value: unknown): string {
  if (value === null || value === undefined) return "";
  const k = spec.kind;
  if (k === "bool") return value ? "on" : "";
  if (k === "date") {
    if (value instanceof Date) return dateValue(value);
    return String(value).slice(0, 10);
  }
  if (k === "list") return listValue(Array.isArray(value) ? (value as string[]) : []);
  return String(value);
}

/** What a form string means, as the value it would store. */
export function decodeField(spec: FieldSpec, raw: string): Value {
  const k = spec.kind;
  if (isChoice(k)) return k.choice.includes(raw) ? raw : null;
  switch (k) {
    case "bool":
      return bool(raw);
    case "date":
      return date(raw);
    case "int":
      return int(raw);
    case "decimal":
      return decimal(raw);
    case "percent":
      return percent(raw);
    case "list":
      return list(raw);
    case "text":
    case "relation":
      return text(raw);
  }
}

/** A comparable key: equal keys mean the same stored value. */
function key(spec: FieldSpec, v: Value): string {
  if (v === null || v === undefined) return "∅";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (Array.isArray(v)) return JSON.stringify(v);
  if (spec.kind === "decimal" || spec.kind === "int" || spec.kind === "percent") {
    return String(Number(v));
  }
  return String(v);
}

const same = (spec: FieldSpec, a: Value, b: Value) => key(spec, a) === key(spec, b);

/** The baseline an edit form carries: every field, as the form shows it. */
export function editBaseline(
  specs: readonly FieldSpec[],
  record: Record<string, unknown>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of specs) out[s.name] = encodeField(s, record[s.name]);
  return out;
}

/** Read the baseline back out of a submitted form. Null when it's missing or mangled. */
export function readBaseline(form: FormData): Record<string, string> | null {
  const raw = form.get(BASELINE_FIELD);
  if (typeof raw !== "string" || raw === "") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ submitted

type Submitted =
  | { set: false }
  | { set: true; value: Value }
  | { set: false; error: string };

/** One submitted field: unchanged, a value, or a refusal. */
function readSubmitted(spec: FieldSpec, form: FormData, present: Set<string>): Submitted {
  const k = spec.kind;

  if (k === "bool") {
    if (!present.has(spec.name)) return { set: false };
    return { set: true, value: bool(form.get(spec.name)) };
  }

  const raw = form.get(spec.name);
  if (typeof raw !== "string") return { set: false };
  const trimmed = raw.trim();

  if (isChoice(k)) {
    // A fixed list never clears: a value outside it is ignored, not stored.
    return k.choice.includes(trimmed) ? { set: true, value: trimmed } : { set: false };
  }

  if (k === "relation") {
    if (trimmed === "") return { set: false };
    if (trimmed === CLEAR) return { set: true, value: null };
    return { set: true, value: trimmed };
  }

  // A list column is never null - an empty box means an empty list.
  if (k === "list") return { set: true, value: list(trimmed === CLEAR ? "" : trimmed) };

  if (trimmed === "" || trimmed === CLEAR) return { set: true, value: null };

  const value = decodeField(spec, trimmed);
  // Something was typed and it doesn't read as a number or a date. Storing
  // null would quietly erase the old value, so it's refused instead.
  if (value === null && (k === "int" || k === "decimal" || k === "percent" || k === "date")) {
    return {
      set: false,
      error: `${spec.label} doesn't look like a ${k === "date" ? "date" : "number"}.`,
    };
  }
  return { set: true, value };
}

// ------------------------------------------------------------------- the plan

export interface EditPlan {
  /** Column → new value, for the fields the user actually changed. */
  patch: Record<string, Value>;
  /** Labels of fields both the user and somebody else changed. */
  conflicts: string[];
  /** Input that couldn't be read. */
  errors: string[];
}

export function planEdit(
  specs: readonly FieldSpec[],
  form: FormData,
  baseline: Record<string, string>,
  current: Record<string, unknown>,
): EditPlan {
  const present = new Set(form.getAll(PRESENT_FIELD).map(String));
  const plan: EditPlan = { patch: {}, conflicts: [], errors: [] };

  for (const spec of specs) {
    // Rule 1: not rendered, never written.
    if (!Object.prototype.hasOwnProperty.call(baseline, spec.name)) continue;

    const submitted = readSubmitted(spec, form, present);
    if ("error" in submitted) {
      plan.errors.push(submitted.error);
      continue;
    }
    if (!submitted.set) continue;

    const next = submitted.value;
    const shown = decodeField(spec, baseline[spec.name]);
    const now = decodeField(spec, encodeField(spec, current[spec.name]));

    // Rule 2: the user didn't change it.
    if (same(spec, next, shown)) continue;

    // Rule 5: the user changed it, and so did somebody else.
    if (!same(spec, now, shown)) {
      plan.conflicts.push(spec.label);
      continue;
    }

    if (same(spec, next, now)) continue;
    plan.patch[spec.name] = next;
  }

  return plan;
}

/** The message for a conflict, naming what collided. */
export function conflictMessage(labels: string[]): string {
  const list =
    labels.length <= 3 ? labels.join(", ") : `${labels.slice(0, 3).join(", ")} and ${labels.length - 3} more`;
  return `Someone else changed ${list} after you opened this form. Nothing was saved, so their change is safe. Reload the page to see the latest, then make your change again.`;
}

export const STALE_FORM_MESSAGE =
  "This form was opened before OneSpace was updated, so it can't tell what you changed. Nothing was saved. Reload the page and make your change again.";

// ---------------------------------------------------------------- the fields

const STAGES = [
  "QUALIFICATION",
  "DISCOVERY",
  "ASSIGNED",
  "INTRODUCTION",
  "PROPOSAL",
  "CONTRACT",
  "CLOSED_WON",
  "CLOSED_LOST",
] as const;

const ACCOUNT_TYPES = [
  "PROSPECT",
  "CURRENT_CUSTOMER",
  "PREVIOUS_CUSTOMER",
  "PARTNER",
  "COMPETITOR",
] as const;

export const ACCOUNT_FIELDS: readonly FieldSpec[] = [
  { name: "name", label: "Account name", kind: "text" },
  { name: "legalName", label: "Legal name", kind: "text" },
  { name: "accountType", label: "Account record type", kind: { choice: ACCOUNT_TYPES } },
  { name: "partnerId", label: "Type", kind: "relation" },
  { name: "ownerId", label: "Account owner", kind: "relation" },
  { name: "parentId", label: "Parent account", kind: "relation" },
  { name: "industry", label: "Industry", kind: "text" },
  { name: "website", label: "Website", kind: "text" },
  { name: "linkedinUrl", label: "LinkedIn", kind: "text" },
  { name: "phone", label: "Phone", kind: "text" },
  { name: "description", label: "Description", kind: "text" },
  { name: "notes", label: "Internal notes", kind: "text" },
  { name: "employees", label: "Employees", kind: "int" },
  { name: "annualRevenue", label: "Annual revenue", kind: "decimal" },
  { name: "xdrSize", label: "XDR size", kind: "int" },
  { name: "teamSize", label: "Team size", kind: "int" },
  { name: "technologyUsed", label: "Technology used", kind: "list" },
  { name: "salesRoles", label: "Sales roles present", kind: "list" },
  { name: "funders", label: "Funders", kind: "list" },
  { name: "escalation", label: "Escalation", kind: "bool" },
  { name: "apolloStage", label: "Apollo implementation stage", kind: "text" },
  { name: "implementationOwner", label: "Implementation owner", kind: "text" },
  { name: "billingStreet", label: "Billing street", kind: "text" },
  { name: "billingCity", label: "Billing city", kind: "text" },
  { name: "billingState", label: "Billing state", kind: "text" },
  { name: "billingPostalCode", label: "Billing postal code", kind: "text" },
  { name: "billingCountry", label: "Billing country", kind: "text" },
  { name: "street", label: "Shipping street", kind: "text" },
  { name: "city", label: "Shipping city", kind: "text" },
  { name: "state", label: "Shipping state", kind: "text" },
  { name: "postalCode", label: "Shipping postal code", kind: "text" },
  { name: "country", label: "Shipping country", kind: "text" },
  { name: "primaryContactId", label: "Primary contact", kind: "relation" },
];

export const CONTACT_FIELDS: readonly FieldSpec[] = [
  { name: "firstName", label: "First name", kind: "text" },
  { name: "lastName", label: "Last name", kind: "text" },
  { name: "clientId", label: "Account", kind: "relation" },
  { name: "title", label: "Title", kind: "text" },
  { name: "email", label: "Email", kind: "text" },
  { name: "phone", label: "Phone", kind: "text" },
  { name: "mobile", label: "Mobile", kind: "text" },
  { name: "fax", label: "Fax", kind: "text" },
  { name: "department", label: "Department", kind: "text" },
  { name: "reportsToId", label: "Reports to", kind: "relation" },
  { name: "linkedinUrl", label: "LinkedIn", kind: "text" },
  { name: "street", label: "Mailing street", kind: "text" },
  { name: "city", label: "Mailing city", kind: "text" },
  { name: "state", label: "Mailing state", kind: "text" },
  { name: "postalCode", label: "Mailing postal code", kind: "text" },
  { name: "country", label: "Mailing country", kind: "text" },
  { name: "notes", label: "Person notes", kind: "text" },
  { name: "description", label: "Description", kind: "text" },
  { name: "leadSource", label: "Lead source", kind: "text" },
  { name: "referralLeadSource", label: "Referral lead source", kind: "text" },
  { name: "noLongerHere", label: "No longer with company", kind: "bool" },
  { name: "optedOutOfEmail", label: "Email opt out", kind: "bool" },
  { name: "ownerId", label: "Contact owner", kind: "relation" },
];

export const DEAL_FIELDS: readonly FieldSpec[] = [
  { name: "name", label: "Opportunity name", kind: "text" },
  { name: "clientId", label: "Account", kind: "relation" },
  { name: "stage", label: "Stage", kind: { choice: STAGES } },
  { name: "type", label: "Opportunity record type", kind: { choice: ["DIRECT", "PARTNER"] } },
  { name: "amount", label: "Amount", kind: "decimal" },
  { name: "hoursSold", label: "Hours sold", kind: "decimal" },
  { name: "closeDate", label: "Close date", kind: "date" },
  { name: "probability", label: "Probability", kind: "percent" },
  { name: "forecastCategory", label: "Forecast category", kind: "text" },
  { name: "partnerId", label: "Type", kind: "relation" },
  { name: "businessType", label: "Business type", kind: "text" },
  { name: "leadSource", label: "Lead source", kind: "text" },
  { name: "paymentTerms", label: "Payment terms", kind: "text" },
  { name: "nextStep", label: "Next step", kind: "text" },
  { name: "description", label: "Description", kind: "text" },
  { name: "lostReason", label: "Lost reason", kind: "text" },
  { name: "lostReasonDetail", label: "Lost reason detail", kind: "text" },
  { name: "customScopeDetail", label: "Custom scope detail", kind: "text" },
  { name: "futurePhaseNotes", label: "Future phase notes", kind: "text" },
  { name: "billingNotes", label: "Billing notes", kind: "text" },
  { name: "projectStartDate", label: "Project start date", kind: "date" },
  { name: "projectCompletionDate", label: "Project completion date", kind: "date" },
  { name: "projectDuration", label: "Project duration", kind: "int" },
  { name: "subcontract", label: "Subcontract", kind: "bool" },
  { name: "partnerHold", label: "Partner hold", kind: "bool" },
  { name: "performancePulse", label: "Performance Pulse opt-in", kind: "bool" },
  { name: "invoiceSentAt", label: "Invoice sent", kind: "date" },
  { name: "invoicePaidAt", label: "Invoice paid", kind: "date" },
  { name: "invoiceSentBeforeOneSpace", label: "Sent before OneSpace", kind: "bool" },
  { name: "csatScore", label: "CSAT score", kind: "int" },
  { name: "isSql", label: "SQL", kind: "bool" },
  { name: "sqlDate", label: "SQL date", kind: "date" },
  { name: "dealLength", label: "Deal length", kind: "int" },
  { name: "auditCompleted", label: "Audit completed", kind: "bool" },
  { name: "auditCompletedDate", label: "Audit completed date", kind: "date" },
  { name: "threeMonthAuditDate", label: "3 month audit date", kind: "date" },
  { name: "contractRef", label: "Contract", kind: "text" },
  { name: "syncedQuoteRef", label: "Synced quote", kind: "text" },
  { name: "campaignSourceRef", label: "Primary campaign source", kind: "text" },
  { name: "ownerId", label: "Opportunity owner", kind: "relation" },
  { name: "leadConsultantId", label: "Lead consultant", kind: "relation" },
  { name: "secondaryConsultantId", label: "Secondary consultant", kind: "relation" },
  { name: "primaryContactId", label: "Primary contact", kind: "relation" },
  { name: "billingContactId", label: "Billing contact", kind: "relation" },
  { name: "partnerAeId", label: "Partner AE", kind: "relation" },
];
