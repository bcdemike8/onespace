import { test } from "node:test";
import assert from "node:assert/strict";
import { BASELINE_FIELD, DEAL_FIELDS, PRESENT_FIELD, editBaseline } from "@/lib/crm/edit";
import { CLEAR } from "@/lib/crm/form";
import { applyEdit, type EditableTable } from "@/lib/crm/save-edit";

/**
 * The whole save, end to end, against an in-memory table.
 *
 * Same calls the server action makes - read the record, plan, write only on
 * an unchanged version - so the behaviour is tested without a database, and
 * without any chance of touching a real one.
 */

function table(rows: Record<string, Record<string, unknown>>) {
  let clock = Date.UTC(2026, 10, 25, 12);
  const writes: Record<string, unknown>[] = [];
  const t: EditableTable & { writes: typeof writes; rows: typeof rows } = {
    rows,
    writes,
    async findUnique({ where }) {
      const r = rows[where.id];
      return r ? structuredClone(r) : null;
    },
    async updateMany({ where, data }) {
      const r = rows[where.id];
      if (!r || (r.updatedAt as Date).getTime() !== where.updatedAt.getTime()) {
        return { count: 0 };
      }
      writes.push(data);
      Object.assign(r, data, { updatedAt: new Date((clock += 1000)) });
      return { count: 1 };
    },
  };
  return t;
}

const deal = () => ({
  id: "d1",
  name: "Acme Implementation",
  clientId: "c1",
  stage: "PROPOSAL",
  type: "DIRECT",
  amount: "5000.00",
  hoursSold: 20,
  probability: 50,
  ownerId: "u-former",
  leadConsultantId: "u-former",
  partnerId: "p-archived",
  businessType: "New Business",
  nextStep: null,
  subcontract: false,
  projectId: "proj1",
  updatedAt: new Date(Date.UTC(2026, 9, 1)),
});

/** A browser submission of the edit page as rendered from `record`. */
function formFrom(record: Record<string, unknown>, changes: Record<string, string> = {}) {
  const baseline = editBaseline(DEAL_FIELDS, record);
  const form = new FormData();
  form.set(BASELINE_FIELD, JSON.stringify(baseline));
  for (const spec of DEAL_FIELDS) {
    const v = changes[spec.name] ?? baseline[spec.name];
    if (spec.kind === "bool") {
      form.append(PRESENT_FIELD, spec.name);
      if (v === "on") form.set(spec.name, "on");
    } else if (spec.kind === "relation" && v === "") form.set(spec.name, CLEAR);
    else form.set(spec.name, v);
  }
  return form;
}

const save = (t: EditableTable, form: FormData) =>
  applyEdit({
    table: t,
    id: "d1",
    specs: DEAL_FIELDS,
    form,
    stamp: () => ({ lastModifiedById: "u-me", lastModifiedAt: new Date(0) }),
  });

test("a no-change save performs no write at all", async () => {
  const t = table({ d1: deal() });
  const result = await save(t, formFrom(deal()));
  assert.deepEqual(result, { ok: true, changed: [] });
  assert.equal(t.writes.length, 0);
});

test("a one-field save writes that field and the audit stamp, nothing else", async () => {
  const t = table({ d1: deal() });
  const result = await save(t, formFrom(deal(), { nextStep: "Kickoff" }));
  assert.equal(result.ok, true);
  assert.deepEqual(t.writes, [
    { nextStep: "Kickoff", lastModifiedById: "u-me", lastModifiedAt: new Date(0) },
  ]);
  assert.equal(t.rows.d1.ownerId, "u-former");
  assert.equal(t.rows.d1.partnerId, "p-archived");
  assert.equal(t.rows.d1.projectId, "proj1");
});

test("two people editing different fields: both changes survive", async () => {
  const t = table({ d1: deal() });
  const alice = formFrom(deal(), { nextStep: "Kickoff" });
  const bob = formFrom(deal(), { amount: "6000" });
  assert.equal((await save(t, alice)).ok, true);
  assert.equal((await save(t, bob)).ok, true);
  assert.equal(t.rows.d1.nextStep, "Kickoff");
  assert.equal(t.rows.d1.amount, 6000);
});

test("a stale form changing the same field is refused and the newer value stays", async () => {
  const t = table({ d1: deal() });
  const alice = formFrom(deal(), { amount: "6000" });
  const bob = formFrom(deal(), { amount: "4000" });
  assert.equal((await save(t, alice)).ok, true);
  const result = await save(t, bob);
  assert.equal(result.ok, false);
  assert.match((result as { error: string }).error, /Amount/);
  assert.equal(t.rows.d1.amount, 6000);
});

test("a write racing another write is refused by the version check", async () => {
  const t = table({ d1: deal() });
  // Somebody writes between our read and our write.
  const real = t.findUnique.bind(t);
  t.findUnique = async (args) => {
    const r = await real(args);
    t.rows.d1.updatedAt = new Date(Date.UTC(2026, 10, 30));
    t.rows.d1.description = "theirs";
    return r;
  };
  const result = await save(t, formFrom(deal(), { nextStep: "ours" }));
  assert.equal(result.ok, false);
  assert.equal(t.rows.d1.nextStep, null);
  assert.equal(t.rows.d1.description, "theirs");
});

test("a form from before this release, without a baseline, saves nothing", async () => {
  const t = table({ d1: deal() });
  const form = formFrom(deal(), { nextStep: "x" });
  form.delete(BASELINE_FIELD);
  const result = await save(t, form);
  assert.equal(result.ok, false);
  assert.equal(t.writes.length, 0);
});

test("record rules can refuse a change before anything is written", async () => {
  const t = table({ d1: deal() });
  const result = await applyEdit({
    table: t,
    id: "d1",
    specs: DEAL_FIELDS,
    form: formFrom(deal(), { name: "" }),
    derive: (patch) => ("name" in patch && !patch.name ? { error: "A deal needs a name." } : {}),
    stamp: () => ({}),
  });
  assert.deepEqual(result, { ok: false, error: "A deal needs a name." });
  assert.equal(t.writes.length, 0);
});
