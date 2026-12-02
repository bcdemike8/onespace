import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import {
  deleteClientSafely,
  deletionBlockers,
  type DeletionDb,
} from "@/lib/crm/deletion";

/**
 * Deleting an account can't take its deals, contacts or history with it.
 *
 * The defect: the client delete counted only projects, time, meetings and
 * email, and the database cascaded a client delete onto its deals - and from
 * there onto product lines, contact roles and files - while contacts,
 * projects and child accounts were silently unlinked.
 */

// ------------------------------------------------------------ in-memory db

type Row = Record<string, unknown>;

/** A tiny CRM: one table per model, with just the queries the delete uses. */
function crm(seed: Partial<Record<string, Row[]>> = {}) {
  const t: Record<string, Row[]> = {
    client: [], deal: [], dealProduct: [], dealContactRole: [], dealFile: [],
    contact: [], project: [], timeEntry: [], meeting: [], mailThread: [],
    ...seed,
  } as Record<string, Row[]>;
  const deletes: string[] = [];
  const dealIdsOf = (clientId: unknown) =>
    t.deal.filter((d) => d.clientId === clientId).map((d) => d.id);
  const projectIdsOf = (clientId: unknown) =>
    t.project.filter((p) => p.clientId === clientId).map((p) => p.id);

  const matches = (row: Row, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => {
      if (k === "deal") return dealIdsOf((v as Row).clientId).includes(row.dealId);
      if (k === "project") return projectIdsOf((v as Row).clientId).includes(row.projectId);
      return row[k] === v;
    });
  const counter = (name: string) => ({
    count: async ({ where }: { where: Record<string, unknown> }) =>
      t[name].filter((r) => matches(r, where)).length,
  });

  const db = {
    deal: counter("deal"),
    dealProduct: counter("dealProduct"),
    dealContactRole: counter("dealContactRole"),
    dealFile: counter("dealFile"),
    contact: counter("contact"),
    project: counter("project"),
    timeEntry: counter("timeEntry"),
    meeting: counter("meeting"),
    mailThread: counter("mailThread"),
    client: {
      ...counter("client"),
      findUnique: async ({ where }: { where: { id: string } }) => {
        const c = t.client.find((r) => r.id === where.id);
        return c ? { id: c.id as string, name: c.name as string } : null;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        deletes.push(where.id);
        t.client = t.client.filter((r) => r.id !== where.id);
      },
    },
  } satisfies DeletionDb;
  return { db, t, deletes };
}

const snapshot = (t: Record<string, Row[]>) => JSON.stringify(t);

// ------------------------------------------------------------------ the rules

test("an account with deals can't be deleted, and nothing under it changes", async () => {
  const { db, t, deletes } = crm({
    client: [{ id: "c1", name: "Acme" }],
    deal: [{ id: "d1", clientId: "c1" }],
    dealProduct: [{ id: "l1", dealId: "d1" }],
    dealContactRole: [{ id: "r1", dealId: "d1", contactId: "k1" }],
    dealFile: [{ id: "f1", dealId: "d1" }],
  });
  const before = snapshot(t);
  const result = await deleteClientSafely(db, "c1", "Acme");
  assert.equal(result.ok, false);
  const error = (result as { error: string }).error;
  assert.match(error, /1 deal \(with 1 product line, 1 contact role, 1 file\)/);
  assert.match(error, /Archive the account instead/);
  assert.deepEqual(deletes, []);
  assert.equal(snapshot(t), before, "every record and association is unchanged");
});

const PROTECTED: [string, Partial<Record<string, Row[]>>, RegExp][] = [
  ["contacts", { contact: [{ id: "k1", clientId: "c1" }] }, /1 contact/],
  ["child accounts", { client: [{ id: "c1", name: "Acme" }, { id: "c2", name: "Acme EU", parentId: "c1" }] }, /1 child account/],
  ["projects", { project: [{ id: "p1", clientId: "c1" }] }, /1 project/],
  ["mail", { mailThread: [{ id: "m1", clientId: "c1" }] }, /1 email thread/],
];
for (const [what, seed, phrase] of PROTECTED) {
  test(`an account with ${what} is protected`, async () => {
    const { db, t, deletes } = crm({ client: [{ id: "c1", name: "Acme" }], ...seed });
    const before = snapshot(t);
    const result = await deleteClientSafely(db, "c1", "Acme");
    assert.equal(result.ok, false);
    assert.match((result as { error: string }).error, phrase);
    assert.deepEqual(deletes, []);
    assert.equal(snapshot(t), before);
  });
}

test("time and meetings logged against the account's projects count too", async () => {
  const { db } = crm({
    client: [{ id: "c1", name: "Acme" }],
    project: [{ id: "p1", clientId: "c1" }],
    timeEntry: [{ id: "t1", projectId: "p1" }, { id: "t2", projectId: "p1" }],
    meeting: [{ id: "mt1", projectId: "p1" }],
  });
  const error = ((await deleteClientSafely(db, "c1", "Acme")) as { error: string }).error;
  assert.match(error, /1 project, 2 logged time entries, 1 meeting/);
});

test("a mistyped confirmation deletes nothing", async () => {
  const { db, deletes } = crm({ client: [{ id: "c1", name: "Acme" }] });
  const result = await deleteClientSafely(db, "c1", "acme");
  assert.equal(result.ok, false);
  assert.deepEqual(deletes, []);
});

test("an account with nothing attached - a mistake - can still be deleted", async () => {
  const { db, deletes, t } = crm({
    client: [{ id: "c1", name: "Acme typo" }, { id: "c9", name: "Other" }],
    deal: [{ id: "d9", clientId: "c9" }],
  });
  assert.deepEqual(await deleteClientSafely(db, "c1", "Acme typo"), { ok: true });
  assert.deepEqual(deletes, ["c1"]);
  assert.equal(t.deal.length, 1, "other accounts' deals untouched");
});

test("the Clients page and the server name the same blockers", () => {
  assert.deepEqual(deletionBlockers({}), []);
  assert.deepEqual(deletionBlockers({ deals: 3, contacts: 2, childAccounts: 1 }), [
    "3 deals",
    "2 contacts",
    "1 child account",
  ]);
});

// ------------------------------------------------------- database safeguard

const schema = readFileSync("prisma/schema.prisma", "utf8");
const relationRule = (model: string, field: string) => {
  const body = schema.slice(schema.indexOf(`model ${model} {`));
  const line = body.split("\n").find((l) => new RegExp(`^\\s+${field}\\s`).test(l)) ?? "";
  return /onDelete: (\w+)/.exec(line)?.[1];
};

test("the schema refuses to delete a client that anything still references", () => {
  assert.equal(relationRule("Deal", "client"), "Restrict");
  assert.equal(relationRule("Contact", "client"), "Restrict");
  assert.equal(relationRule("Project", "client"), "Restrict");
  assert.equal(relationRule("Client", "parent"), "Restrict");
});

test("the migration only changes those four constraints", () => {
  const sql = readFileSync(
    "prisma/migrations/20261203090000_protect_client_relations/migration.sql",
    "utf8",
  );
  const statements = sql
    .split("\n")
    .filter((l) => l.trim() && !l.trim().startsWith("--"))
    .join("\n");
  for (const [table, column] of [
    ["Deal", "clientId"],
    ["Contact", "clientId"],
    ["Project", "clientId"],
    ["Client", "parentId"],
  ]) {
    assert.match(
      statements,
      new RegExp(`ALTER TABLE "${table}" ADD CONSTRAINT "${table}_${column}_fkey" FOREIGN KEY \\("${column}"\\) REFERENCES "Client"\\("id"\\) ON DELETE RESTRICT`),
    );
  }
  // Nothing that touches data or drops anything but those constraints.
  assert.doesNotMatch(statements, /^\s*(DELETE|UPDATE|INSERT|TRUNCATE)\b/im);
  assert.doesNotMatch(statements, /DROP (TABLE|COLUMN)/i);
  assert.equal((statements.match(/DROP CONSTRAINT/g) ?? []).length, 4);
});

// ------------------------------------------- against a real, throwaway database

/**
 * Proves the database itself refuses. Needs a real Postgres with the OneSpace
 * schema and this migration applied; runs only when ONESPACE_TEST_DATABASE_URL
 * points at a throwaway database - never the live one by accident.
 */
const URL = process.env.ONESPACE_TEST_DATABASE_URL;

test("the database refuses to delete a client with a deal", { skip: !URL }, async () => {
  const db = new PrismaClient({ datasources: { db: { url: URL } } });
  const tag = `delete-guard-${Date.now()}`;
  try {
    const client = await db.client.create({ data: { name: tag } });
    const deal = await db.deal.create({ data: { name: tag, clientId: client.id } });
    await assert.rejects(db.client.delete({ where: { id: client.id } }));
    assert.ok(await db.deal.findUnique({ where: { id: deal.id } }));
    await db.deal.delete({ where: { id: deal.id } });
    await db.client.delete({ where: { id: client.id } });
  } finally {
    await db.$disconnect();
  }
});
