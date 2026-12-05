"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { mergeAccounts, undoMerge, type MergeResult } from "@/lib/crm/merge";

/**
 * Merging duplicate accounts from the Possible duplicates report.
 *
 * Admin-only, like the Salesforce import and deleting a client: a merge
 * moves every project, deal and email thread on an account in one click.
 */

export interface MergeState {
  results?: MergeResult[];
}

const refresh = () => {
  revalidatePath("/crm", "layout");
  revalidatePath("/clients");
};

/**
 * Every ticked account, merged into the account chosen to keep in its group.
 *
 * Ticks arrive as "group|account". The account to keep is read from that
 * group's radio rather than sent with the tick, so changing which one to
 * keep after ticking can't leave a tick pointing at the old choice.
 *
 * One merge at a time, each in its own transaction: one that is refused -
 * an account that turned out to be in Salesforce, or was merged by somebody
 * else a minute ago - doesn't stop the rest, and says why.
 */
export async function mergeSelectedAction(
  _prev: MergeState,
  form: FormData,
): Promise<MergeState> {
  const user = await requireAdmin();

  const pairs: { keep: string; merge: string }[] = [];
  for (const value of new Set(form.getAll("merge").map(String))) {
    const [group, id] = value.split("|");
    const keep = String(form.get(`keep.${group}`) ?? "");
    if (!group || !id || !keep) continue;
    pairs.push({ keep, merge: id });
  }
  if (pairs.length === 0) {
    return { results: [{ ok: false, message: "Nothing was ticked." }] };
  }

  const results: MergeResult[] = [];
  for (const p of pairs) {
    if (p.keep === p.merge) {
      results.push({ ok: false, message: "An account ticked to merge was also the one chosen to keep, so it was left alone." });
      continue;
    }
    results.push(await mergeAccounts(p.keep, p.merge, { id: user.id, name: user.name }));
  }

  refresh();
  return { results };
}

export async function undoMergeAction(_prev: MergeState, form: FormData): Promise<MergeState> {
  await requireAdmin();
  const id = String(form.get("id") ?? "");
  const result = await undoMerge(id);
  refresh();
  return { results: [result] };
}
