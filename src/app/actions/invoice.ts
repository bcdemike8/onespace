"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireAdmin, requireUser } from "@/lib/auth";
import { parseMark, safeBack, withParams } from "@/lib/crm/invoice";
import { asHoldFilter } from "@/lib/crm/uninvoiced";
import { beforeWhere } from "@/lib/crm/uninvoiced-data";

/**
 * Marking deals as invoiced, from the Not invoiced report and the deal page.
 *
 * Plain form actions, so the buttons work without JavaScript and each one is
 * a single click. Marking one deal is ordinary work and any signed-in user
 * can do it, like editing the deal; labelling every earlier deal at once
 * rewrites hundreds of rows and is admin-only, like the import.
 */

const REPORT = "/crm/deals/uninvoiced";

const refresh = (id?: string) => {
  revalidatePath("/crm", "layout");
  if (id) revalidatePath(`/crm/deals/${id}`);
};

/** One deal, sent on the date beside the button (today unless changed). */
export async function markInvoiceSentAction(form: FormData) {
  return mark(form, "date");
}

/** One deal, labelled "Sent before OneSpace" with no date. */
export async function markInvoiceSentBeforeAction(form: FormData) {
  return mark(form, "before");
}

/**
 * Each button has its own action rather than one action reading which
 * button was pressed: a submit button's name and value don't reliably reach
 * a server action, and the label button quietly saving today's date instead
 * is exactly the mistake nobody would notice.
 */
async function mark(form: FormData, how: "date" | "before") {
  const user = await requireUser();
  const id = String(form.get("id") ?? "");
  const back = safeBack(form.get("back") as string | null, REPORT);
  if (!id) redirect(back);

  const values = parseMark(how, form.get("sentOn") as string | null);

  await db.deal.update({
    where: { id },
    data: { ...values, lastModifiedById: user.id, lastModifiedAt: new Date() },
  });

  refresh(id);
  // On the report the row disappears, so say what happened and offer the
  // way back. On the deal page the field itself changes, which says enough.
  redirect(back.startsWith(REPORT) ? withParams(back, { marked: id, bulk: null }) : back);
}

/** Undo a mark just made from the report: back to not invoiced. */
export async function undoInvoiceMarkAction(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id") ?? "");
  const back = safeBack(form.get("back") as string | null, REPORT);

  if (id) {
    await db.deal.update({
      where: { id },
      data: {
        invoiceSentAt: null,
        invoiceSentBeforeOneSpace: false,
        lastModifiedById: user.id,
        lastModifiedAt: new Date(),
      },
    });
    refresh(id);
  }
  redirect(withParams(back, { marked: null }));
}

/**
 * Every won deal closed before the cutoff that isn't marked yet, labelled
 * "Sent before OneSpace" in one go - under the same filters as the view the
 * button was on, so what the confirmation counted is what gets marked.
 */
export async function markEarlierSentAction(form: FormData) {
  const user = await requireAdmin();
  const back = safeBack(form.get("back") as string | null, REPORT);

  const sinceValue = String(form.get("since") ?? "");
  const since = /^\d{4}-\d{2}-\d{2}$/.test(sinceValue)
    ? new Date(`${sinceValue}T00:00:00.000Z`)
    : null;
  // No cutoff means "everything", and "label everything as invoiced" is not
  // a thing this button should ever do by accident.
  if (!since || Number.isNaN(since.getTime())) redirect(withParams(back, { confirm: null }));

  const blank = (k: string) => {
    const v = String(form.get(k) ?? "");
    return v ? v : undefined;
  };

  const { count } = await db.deal.updateMany({
    where: beforeWhere(since, {
      owner: blank("owner"),
      type: blank("type"),
      hold: asHoldFilter(blank("hold")),
    }),
    data: {
      invoiceSentBeforeOneSpace: true,
      lastModifiedById: user.id,
      lastModifiedAt: new Date(),
    },
  });

  refresh();
  redirect(withParams(back, { confirm: null, marked: null, bulk: String(count) }));
}

// ------------------------------------------------------- several at once

/** The deals ticked on the report, sent on the date in the bar. */
export async function markSelectedSentAction(form: FormData) {
  return markSelected(form, "date");
}

/** The deals ticked on the report, labelled "Sent before OneSpace". */
export async function markSelectedBeforeAction(form: FormData) {
  return markSelected(form, "before");
}

/**
 * Mark every ticked deal the same way, in one write.
 *
 * Only deals still not invoiced are touched, so a deal somebody else marked
 * a minute ago keeps their date rather than getting this one. Every row in
 * the batch gets the same modified time, and that time is the batch's name:
 * Undo puts back exactly the rows carrying it, and a row somebody has
 * edited since has a new time and is left alone.
 */
async function markSelected(form: FormData, how: "date" | "before") {
  const user = await requireUser();
  const back = safeBack(form.get("back") as string | null, REPORT);

  const ids = [...new Set(form.getAll("ids").map(String).filter(Boolean))];
  if (ids.length === 0) redirect(back);

  const values = parseMark(how, form.get("sentOn") as string | null);
  const stamp = new Date();

  await db.deal.updateMany({
    where: { id: { in: ids }, invoiceSentAt: null, invoiceSentBeforeOneSpace: false },
    data: { ...values, lastModifiedById: user.id, lastModifiedAt: stamp },
  });

  refresh();
  redirect(withParams(back, { marked: null, bulk: null, batch: String(stamp.getTime()) }));
}

/** Undo a batch just marked from the report: those deals back to not invoiced. */
export async function undoBatchAction(form: FormData) {
  const user = await requireUser();
  const back = safeBack(form.get("back") as string | null, REPORT);
  const at = Number(form.get("batch"));

  if (Number.isFinite(at) && at > 0) {
    await db.deal.updateMany({
      where: { lastModifiedById: user.id, lastModifiedAt: new Date(at) },
      data: {
        invoiceSentAt: null,
        invoiceSentBeforeOneSpace: false,
        lastModifiedById: user.id,
        lastModifiedAt: new Date(),
      },
    });
    refresh();
  }
  redirect(withParams(back, { batch: null }));
}
