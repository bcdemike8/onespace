/**
 * Apply an edit form to one stored record, changing only what the user changed.
 *
 * The database is passed in rather than imported, so the whole save - read,
 * plan, conflict check, compare-and-set write - runs in tests against an
 * in-memory table (tests/crm-save-edit.test.ts) without a database anywhere.
 *
 * The write is conditional on the record's updatedAt still being what was
 * read a moment earlier. If anything wrote to the record in between, nothing
 * is saved and the user is told, rather than our write landing on top of
 * theirs.
 */

import {
  STALE_FORM_MESSAGE,
  conflictMessage,
  planEdit,
  readBaseline,
  type FieldSpec,
} from "@/lib/crm/edit";

/** The two calls this needs from a Prisma model delegate. */
export interface EditableTable {
  findUnique(args: { where: { id: string } }): Promise<Record<string, unknown> | null>;
  updateMany(args: {
    where: { id: string; updatedAt: Date };
    data: Record<string, unknown>;
  }): Promise<{ count: number }>;
}

export type EditResult =
  | { ok: true; changed: string[] }
  | { ok: false; error: string };

export interface ApplyEditOptions {
  table: EditableTable;
  id: string;
  specs: readonly FieldSpec[];
  form: FormData;
  /**
   * Record-specific rules, run on the planned change before it is written.
   * Returns an error to refuse, or extra columns that follow from the change
   * (a stage's won/closed flags, say). Never sees fields the user didn't change.
   */
  derive?: (
    patch: Record<string, unknown>,
    current: Record<string, unknown>,
  ) => { error?: string; extra?: Record<string, unknown> };
  /** Columns stamped on every real change: who and when. */
  stamp: () => Record<string, unknown>;
}

export async function applyEdit(opts: ApplyEditOptions): Promise<EditResult> {
  const { table, id, specs, form } = opts;

  const baseline = readBaseline(form);
  if (!baseline) return { ok: false, error: STALE_FORM_MESSAGE };

  const current = await table.findUnique({ where: { id } });
  if (!current) return { ok: false, error: "That record no longer exists." };

  const plan = planEdit(specs, form, baseline, current);
  if (plan.errors.length) return { ok: false, error: plan.errors[0] };
  if (plan.conflicts.length) return { ok: false, error: conflictMessage(plan.conflicts) };

  const changed = Object.keys(plan.patch);
  // Saving a form nobody changed writes nothing at all - not even the
  // "last modified" stamp, which would otherwise claim an edit that didn't happen.
  if (changed.length === 0) return { ok: true, changed };

  let extra: Record<string, unknown> = {};
  if (opts.derive) {
    const d = opts.derive(plan.patch, current);
    if (d.error) return { ok: false, error: d.error };
    extra = d.extra ?? {};
  }

  const updatedAt = current.updatedAt;
  if (!(updatedAt instanceof Date)) {
    return { ok: false, error: "This record can't be edited safely: it has no version stamp." };
  }

  const { count } = await table.updateMany({
    where: { id, updatedAt },
    data: { ...plan.patch, ...extra, ...opts.stamp() },
  });
  if (count === 0) return { ok: false, error: conflictMessage(["this record"]) };

  return { ok: true, changed };
}
