/**
 * Tying a new project to the deal it came from, and to that deal's account.
 *
 * A project and a deal are linked by `Deal.projectId`, and a project's
 * account is `Project.clientId`. Both have to agree: a project filed under
 * one account and linked to another account's deal reads as revenue on the
 * wrong customer and hours on the wrong deal. So the deal decides the
 * account, and a deal that is already some other project's is refused rather
 * than quietly moved.
 *
 * Pure, so the form and the action share one set of rules and they can be
 * tested without a database.
 */

import type { DealStage } from "@prisma/client";

/** What the New Project form needs to know about a deal. */
export interface DealChoice {
  id: string;
  name: string;
  clientId: string;
  clientName: string;
  partnerId: string | null;
  stage: DealStage;
  closeDate: string | null; // YYYY-MM-DD
  amount: number | null;
  hoursSold: number | null;
}

/**
 * How far back a won deal is offered when no account has been picked yet.
 * Most won deals predate OneSpace and will never get a project here; listing
 * all of them would bury the one somebody is looking for. Once an account is
 * picked, every one of its unlinked deals is offered, however old.
 */
export const RECENT_WON_DAYS = 180;

/**
 * The deals to offer, best first: open ones (the project is often started
 * before the paperwork closes), then won ones, newest close date first.
 */
export function dealsToOffer(
  deals: DealChoice[],
  clientId: string,
  todayIso: string,
): DealChoice[] {
  const cutoff = new Date(
    Date.parse(todayIso) - RECENT_WON_DAYS * 86_400_000,
  )
    .toISOString()
    .slice(0, 10);

  const offered = deals.filter((d) => {
    if (d.stage === "CLOSED_LOST") return false;
    if (clientId) return d.clientId === clientId;
    if (d.stage !== "CLOSED_WON") return true;
    return d.closeDate !== null && d.closeDate >= cutoff;
  });

  const open = (d: DealChoice) => (d.stage === "CLOSED_WON" ? 1 : 0);
  return offered.sort(
    (a, b) =>
      open(a) - open(b) ||
      (b.closeDate ?? "").localeCompare(a.closeDate ?? "") ||
      a.name.localeCompare(b.name),
  );
}

/** The deal as the server reads it when the form is submitted. */
export interface DealOnFile {
  id: string;
  name: string;
  clientId: string;
  clientName: string;
  partnerId: string | null;
  stage: DealStage;
  projectId: string | null;
  projectName: string | null;
}

export type DealLink =
  | { ok: true; clientId: string; partnerId: string | null }
  | { ok: false; error: string };

/**
 * Check a chosen deal against the account and partner typed on the form, and
 * settle what the project is filed under.
 *
 * The account comes from the deal - a blank account takes the deal's, and a
 * different one is refused, because guessing which of the two was meant is
 * how a project ends up on the wrong customer. The partner follows the deal
 * only where none was chosen: who it came through can legitimately differ.
 */
export function resolveDealLink(
  deal: DealOnFile | null,
  form: { clientId: string | null; partnerId: string | null },
): DealLink {
  if (!deal) {
    return { ok: false, error: "That deal no longer exists - pick it again." };
  }
  if (deal.projectId) {
    return {
      ok: false,
      error: `"${deal.name}" is already linked to the project "${deal.projectName ?? "another project"}". Pick a different deal, or leave it blank.`,
    };
  }
  if (deal.stage === "CLOSED_LOST") {
    return {
      ok: false,
      error: `"${deal.name}" was lost - a project can't come from it.`,
    };
  }
  if (form.clientId && form.clientId !== deal.clientId) {
    return {
      ok: false,
      error: `"${deal.name}" belongs to ${deal.clientName}, not the client picked. Pick ${deal.clientName} as the client, or a different deal.`,
    };
  }
  return {
    ok: true,
    clientId: deal.clientId,
    partnerId: form.partnerId || deal.partnerId,
  };
}
