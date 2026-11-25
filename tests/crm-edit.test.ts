import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACCOUNT_FIELDS,
  BASELINE_FIELD,
  CONTACT_FIELDS,
  DEAL_FIELDS,
  PRESENT_FIELD,
  editBaseline,
  planEdit,
  readBaseline,
} from "@/lib/crm/edit";
import { CLEAR } from "@/lib/crm/form";

/**
 * Editing a record changes only what the user changed.
 *
 * These are the rules behind every Save on an account, contact or deal. The
 * defect they replace: the edit forms sent every field back, a dropdown
 * whose list didn't contain the stored value sent "— none —", and the server
 * wrote all of it - so editing a deal owned by a former colleague erased its
 * owner, and saving an old form reverted other people's changes.
 */

// A deal as the database holds it: imported from Salesforce, owned by a
// former colleague, on an archived platform, with OneSpace-only fields set.
const DEAL = {
  id: "d1",
  name: "Acme Implementation",
  clientId: "c-archived",
  stage: "CLOSED_WON",
  type: "PARTNER",
  amount: "7000.00",
  hoursSold: 40,
  closeDate: new Date("2025-07-22T00:00:00Z"),
  probability: 100,
  forecastCategory: "Closed",
  partnerId: "p-archived",
  businessType: "Renewal - legacy",
  leadSource: "Partner",
  paymentTerms: "Net 30",
  nextStep: null,
  description: "Imported from Salesforce",
  lostReason: null,
  lostReasonDetail: null,
  customScopeDetail: null,
  futurePhaseNotes: null,
  billingNotes: "Bill quarterly",
  projectStartDate: null,
  projectCompletionDate: null,
  projectDuration: null,
  subcontract: true,
  partnerHold: false,
  performancePulse: false,
  invoiceSentAt: new Date("2025-08-01T00:00:00Z"),
  invoicePaidAt: null,
  csatScore: null,
  isSql: false,
  sqlDate: null,
  dealLength: null,
  auditCompleted: false,
  auditCompletedDate: null,
  threeMonthAuditDate: null,
  contractRef: null,
  syncedQuoteRef: null,
  campaignSourceRef: null,
  ownerId: "u-former",
  leadConsultantId: "u-former-2",
  secondaryConsultantId: null,
  primaryContactId: "k1",
  billingContactId: "k2",
  partnerAeId: "k3",
  // Not on the form at all - never part of an edit.
  projectId: "proj1",
  sfdcId: "006ao000001AbCd",
};

/**
 * The form a browser would submit: the baseline the page carried, every
 * field as it was rendered, then the user's changes on top.
 */
function submit(
  specs: typeof DEAL_FIELDS,
  record: Record<string, unknown>,
  changes: Record<string, string | null> = {},
) {
  const baseline = editBaseline(specs, record);
  const form = new FormData();
  form.set(BASELINE_FIELD, JSON.stringify(baseline));
  for (const spec of specs) {
    const shown = changes[spec.name] !== undefined ? changes[spec.name] : baseline[spec.name];
    if (spec.kind === "bool") {
      form.append(PRESENT_FIELD, spec.name);
      if (shown === "on") form.set(spec.name, "on");
    } else if (spec.kind === "relation" && (shown === "" || shown === null)) {
      // An empty relation renders with "— none —" selected.
      form.set(spec.name, CLEAR);
    } else {
      form.set(spec.name, shown ?? "");
    }
  }
  return { form, baseline };
}

test("saving a form with no changes writes nothing", () => {
  for (const [specs, record] of [
    [DEAL_FIELDS, DEAL],
    [ACCOUNT_FIELDS, { name: "Acme", accountType: "CURRENT_CUSTOMER", ownerId: "u-former", parentId: "c-archived", funders: ["Acme, Inc.", "Beta"], annualRevenue: "1200000.50", escalation: true }],
    [CONTACT_FIELDS, { lastName: "Lee", clientId: "c-archived", ownerId: "u-former", email: "lee@acme.com", noLongerHere: true }],
  ] as const) {
    const { form, baseline } = submit(specs, record);
    const plan = planEdit(specs, form, baseline, record);
    assert.deepEqual(plan.patch, {});
    assert.deepEqual(plan.conflicts, []);
    assert.deepEqual(plan.errors, []);
  }
});

test("editing one field changes only that field", () => {
  const { form, baseline } = submit(DEAL_FIELDS, DEAL, { nextStep: "Send renewal" });
  const plan = planEdit(DEAL_FIELDS, form, baseline, DEAL);
  assert.deepEqual(plan.patch, { nextStep: "Send renewal" });
});

test("a former colleague stays the owner when something else is edited", () => {
  const { form, baseline } = submit(DEAL_FIELDS, DEAL, { amount: "7500" });
  const plan = planEdit(DEAL_FIELDS, form, baseline, DEAL);
  assert.deepEqual(plan.patch, { amount: 7500 });
  assert.ok(!("ownerId" in plan.patch));
  assert.ok(!("leadConsultantId" in plan.patch));
});

test("the old defect: a dropdown that drops the owner can't erase it", () => {
  // What the browser sent before the fix, when the owner wasn't in the list:
  // the field arrives empty. An empty relation is now "unchanged".
  const { form, baseline } = submit(DEAL_FIELDS, DEAL);
  form.set("ownerId", "");
  form.set("leadConsultantId", "");
  form.set("partnerId", "");
  form.set("clientId", "");
  const plan = planEdit(DEAL_FIELDS, form, baseline, DEAL);
  assert.deepEqual(plan.patch, {});
});

test("a field missing from the submission is left alone", () => {
  const { form, baseline } = submit(DEAL_FIELDS, DEAL);
  form.delete("billingNotes");
  form.delete("ownerId");
  form.delete("amount");
  assert.deepEqual(planEdit(DEAL_FIELDS, form, baseline, DEAL).patch, {});
});

test("an unticked box only counts if the form says it rendered the box", () => {
  const { form, baseline } = submit(DEAL_FIELDS, DEAL);
  // Remove the subcontract box entirely - no value, no presence marker.
  form.delete("subcontract");
  const present = form.getAll(PRESENT_FIELD).filter((n) => n !== "subcontract");
  form.delete(PRESENT_FIELD);
  for (const p of present) form.append(PRESENT_FIELD, p);
  assert.deepEqual(planEdit(DEAL_FIELDS, form, baseline, DEAL).patch, {});
});

test("unticking a box that was rendered is a real change", () => {
  const { form, baseline } = submit(DEAL_FIELDS, DEAL, { subcontract: "" });
  assert.deepEqual(planEdit(DEAL_FIELDS, form, baseline, DEAL).patch, { subcontract: false });
});

test("archived accounts, archived platforms and legacy picklist values are kept", () => {
  const { form, baseline } = submit(DEAL_FIELDS, DEAL, { description: "Updated" });
  const plan = planEdit(DEAL_FIELDS, form, baseline, DEAL);
  assert.deepEqual(plan.patch, { description: "Updated" });
  for (const kept of ["clientId", "partnerId", "businessType", "forecastCategory"]) {
    assert.ok(!(kept in plan.patch), `${kept} must not be written`);
  }
});

test("relationships nobody touched are preserved", () => {
  const { form, baseline } = submit(DEAL_FIELDS, DEAL, { paymentTerms: "Net 45" });
  const plan = planEdit(DEAL_FIELDS, form, baseline, DEAL);
  for (const rel of ["primaryContactId", "billingContactId", "partnerAeId", "clientId"]) {
    assert.ok(!(rel in plan.patch));
  }
});

test("choosing — none — deliberately clears the field", () => {
  const { form, baseline } = submit(DEAL_FIELDS, DEAL, { ownerId: CLEAR, billingNotes: "" });
  const plan = planEdit(DEAL_FIELDS, form, baseline, DEAL);
  assert.deepEqual(plan.patch, { ownerId: null, billingNotes: null });
});

test("reassigning an owner is a normal change", () => {
  const { form, baseline } = submit(DEAL_FIELDS, DEAL, { ownerId: "u-current" });
  assert.deepEqual(planEdit(DEAL_FIELDS, form, baseline, DEAL).patch, { ownerId: "u-current" });
});

test("a value somebody else changed is kept when this form didn't touch it", () => {
  const { form, baseline } = submit(DEAL_FIELDS, DEAL, { nextStep: "Call Monday" });
  // Meanwhile a colleague moved the amount and the owner.
  const now = { ...DEAL, amount: "9000.00", ownerId: "u-current" };
  const plan = planEdit(DEAL_FIELDS, form, baseline, now);
  assert.deepEqual(plan.patch, { nextStep: "Call Monday" });
  assert.deepEqual(plan.conflicts, []);
});

test("an out-of-date form can't overwrite the same field somebody else changed", () => {
  const { form, baseline } = submit(DEAL_FIELDS, DEAL, { amount: "7500", nextStep: "x" });
  const now = { ...DEAL, amount: "9000.00" };
  const plan = planEdit(DEAL_FIELDS, form, baseline, now);
  assert.deepEqual(plan.conflicts, ["Amount"]);
  assert.ok(!("amount" in plan.patch));
});

test("OneSpace-only fields are untouched unless edited", () => {
  const { form, baseline } = submit(DEAL_FIELDS, DEAL, { nextStep: "x" });
  const plan = planEdit(DEAL_FIELDS, form, baseline, DEAL);
  assert.ok(!("hoursSold" in plan.patch));
  // Never on a form, so never in a plan, whatever is submitted.
  form.set("projectId", "proj-other");
  form.set("sfdcId", "evil");
  const again = planEdit(DEAL_FIELDS, form, baseline, DEAL);
  assert.ok(!("projectId" in again.patch));
  assert.ok(!("sfdcId" in again.patch));
});

test("hours sold, a OneSpace field, saves when it is the one edited", () => {
  const { form, baseline } = submit(DEAL_FIELDS, DEAL, { hoursSold: "60" });
  assert.deepEqual(planEdit(DEAL_FIELDS, form, baseline, DEAL).patch, { hoursSold: 60 });
});

test("a list with commas inside a value survives an unrelated edit", () => {
  const account = { name: "Acme", accountType: "PARTNER", funders: ["Acme, Inc.", "Beta"] };
  const { form, baseline } = submit(ACCOUNT_FIELDS, account, { phone: "555" });
  const plan = planEdit(ACCOUNT_FIELDS, form, baseline, account);
  assert.deepEqual(plan.patch, { phone: "555" });
});

test("a contact on an archived account stays on it when edited", () => {
  const contact = { lastName: "Lee", clientId: "c-archived", ownerId: "u-former" };
  const { form, baseline } = submit(CONTACT_FIELDS, contact, { title: "VP Sales" });
  form.set("clientId", ""); // what the old dropdown would have sent
  const plan = planEdit(CONTACT_FIELDS, form, baseline, contact);
  assert.deepEqual(plan.patch, { title: "VP Sales" });
});

test("typing something unreadable into a number or date refuses rather than erasing", () => {
  const { form, baseline } = submit(DEAL_FIELDS, DEAL, { amount: "seven thousand" });
  const plan = planEdit(DEAL_FIELDS, form, baseline, DEAL);
  assert.equal(plan.errors.length, 1);
  assert.ok(!("amount" in plan.patch));
});

test("a value outside a fixed list is ignored, never stored", () => {
  const { form, baseline } = submit(DEAL_FIELDS, DEAL, { stage: "NOT_A_STAGE" });
  assert.deepEqual(planEdit(DEAL_FIELDS, form, baseline, DEAL).patch, {});
});

test("a form without its baseline is not trusted", () => {
  const form = new FormData();
  assert.equal(readBaseline(form), null);
  form.set(BASELINE_FIELD, "{not json");
  assert.equal(readBaseline(form), null);
});
