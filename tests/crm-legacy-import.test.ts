import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  LEGACY_IMPORT_FLAG,
  LEGACY_IMPORT_UNLOCK,
  LegacyImportDisabledError,
  legacyImportAllowed,
} from "@/lib/crm/legacy-import";

/**
 * The original Salesforce importer can't be run by accident.
 *
 * It rewrites every mapped field, blanks included, over current OneSpace
 * data. These tests prove every way in refuses before anything is read
 * or written. They need no database: each refusal happens before one is
 * opened. To be certain, the importer's database address is pointed at a
 * port where nothing listens - a guard that failed would surface as a
 * connection error, not as the refusal asserted here.
 */
process.env.DATABASE_URL = "postgresql://blocked:blocked@127.0.0.1:1/blocked";
delete process.env[LEGACY_IMPORT_FLAG];

const CSV = "Id,Name\n001ao00000AAAAAAAA,Acme\n";

test("every import step refuses before touching anything", async () => {
  const lib = await import("@/lib/crm/import");
  const steps: [string, () => Promise<unknown>][] = [
    ["people", () => lib.importPeople(CSV, { kind: "create" })],
    ["accounts", () => lib.importAccounts(CSV)],
    ["products", () => lib.importProducts(CSV)],
    ["contacts", () => lib.importContacts(CSV)],
    ["deals", () => lib.importDeals(CSV)],
    ["lines", () => lib.importLines(CSV)],
    ["roles", () => lib.importContactRoles(CSV)],
  ];
  for (const [name, run] of steps) {
    await assert.rejects(run(), LegacyImportDisabledError, `${name} must refuse`);
  }
});

test("only the exact unlock value unlocks it - not 'true', not '1'", () => {
  assert.equal(legacyImportAllowed({}), false);
  assert.equal(legacyImportAllowed({ [LEGACY_IMPORT_FLAG]: "true" }), false);
  assert.equal(legacyImportAllowed({ [LEGACY_IMPORT_FLAG]: "1" }), false);
  assert.equal(legacyImportAllowed({ [LEGACY_IMPORT_FLAG]: LEGACY_IMPORT_UNLOCK }), true);
});

test("the web action refuses every request, whoever sends it", async () => {
  const { importSfdcAction } = await import("@/app/actions/crm");
  const form = new FormData();
  form.set("step", "deals");
  form.set("csv", CSV);
  const result = await importSfdcAction({}, form);
  assert.match(result.error ?? "", /retired/);
  assert.equal(result.report, undefined);
});

test("the web action doesn't load the importer at all", () => {
  const src = readFileSync("src/app/actions/crm.ts", "utf8");
  assert.doesNotMatch(src, /import\(\s*["']@\/lib\/crm\/import["']\s*\)/);
  assert.doesNotMatch(src, /import(People|Accounts|Products|Contacts|Deals|Lines|ContactRoles)\(/);
  // Only a type comes from the importer module, which is erased at build.
  assert.match(src, /import type \{ StepReport \} from "@\/lib\/crm\/import";/);
});

test("the upload page and its navigation link are gone", () => {
  const page = readFileSync("src/app/(app)/crm/import/page.tsx", "utf8");
  assert.doesNotMatch(page, /ImportSfdc|importSfdcAction|<form/);
  const layout = readFileSync("src/app/(app)/layout.tsx", "utf8");
  assert.doesNotMatch(layout, /"\/crm\/import"/);
});

const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

function runScript(args: string[], env: Record<string, string> = {}) {
  const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env };
  delete childEnv[LEGACY_IMPORT_FLAG];
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/import-sfdc.ts", ...args], {
    env: childEnv,
    encoding: "utf8",
    timeout: 60_000,
  });
}

test("npm run import:sfdc refuses, and leaves the export files untouched", () => {
  const dir = mkdtempSync(join(tmpdir(), "sfdc-retired-"));
  try {
    const file = join(dir, "Account.csv");
    writeFileSync(file, CSV);
    const before = sha(file);
    const run = runScript([dir]);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /retired/);
    assert.match(run.stderr, /Nothing was read or written/);
    assert.equal(sha(file), before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--columns, which reads only CSV headers, still works", () => {
  const dir = mkdtempSync(join(tmpdir(), "sfdc-columns-"));
  try {
    writeFileSync(join(dir, "Account.csv"), CSV);
    const run = runScript([dir, "--columns"]);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Account\.csv — 2 columns/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
