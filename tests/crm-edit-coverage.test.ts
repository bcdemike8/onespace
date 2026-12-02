import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ACCOUNT_FIELDS, CONTACT_FIELDS, DEAL_FIELDS } from "@/lib/crm/edit";

/**
 * Every field on an edit form is one the save knows about, and vice versa.
 *
 * An edit saves only fields listed in lib/crm/edit.ts. A field added to a
 * form but not to that list would quietly never save on an edit; a field
 * listed but not on the form is harmless but stale. Either way this fails,
 * so whoever adds the next field finds out here rather than from a user.
 */
const cases = [
  ["DealForm", DEAL_FIELDS],
  ["AccountForm", ACCOUNT_FIELDS],
  ["ContactForm", CONTACT_FIELDS],
] as const;

for (const [form, specs] of cases) {
  test(`${form}: every field it renders is saved on edit, and nothing else`, () => {
    const src = readFileSync(`src/components/crm/${form}.tsx`, "utf8");
    const rendered = new Set(
      [...src.matchAll(/\bname="([A-Za-z]+)"/g)].map((m) => m[1]).filter((n) => n !== "id"),
    );
    const listed = new Set(specs.map((s) => s.name));
    assert.deepEqual(
      [...rendered].filter((n) => !listed.has(n)),
      [],
      `rendered on ${form} but missing from lib/crm/edit.ts - edits to it would not save`,
    );
    assert.deepEqual([...listed].filter((n) => !rendered.has(n)), [], `listed but not on ${form}`);
  });
}
