"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import {
  bool,
  choice,
  date,
  decimal,
  int,
  list,
  percent,
  relation,
  required,
  stageFlags,
  defaultProbability,
  text,
} from "@/lib/crm/form";
import {
  cleanContact,
  contactProblem,
  isBillingRole,
} from "@/lib/crm/contact-roles";
import { RESET, cloneName } from "@/lib/crm/clone";
import { ACCOUNT_FIELDS, CONTACT_FIELDS, DEAL_FIELDS } from "@/lib/crm/edit";
import { applyEdit, type EditableTable } from "@/lib/crm/save-edit";

/**
 * Writing to the CRM.
 *
 * One action per record type, handling create and update through the same
 * path: a form that creates and a form that edits are the same form, and
 * giving them separate actions is how the two drift until one of them forgets
 * a field somebody has been filling in for a month.
 *
 * requireUser rather than requireAdmin. Importing the CRM rewrites thousands
 * of rows and is admin-only for that reason; correcting one phone number is
 * ordinary work, and locking it behind an admin means the correction never
 * gets made.
 *
 * Every action records who touched the record and when, in the same fields
 * the Salesforce import wrote - so a page can't tell you whether "Last
 * modified by" means Salesforce or OneSpace, which is exactly right: it
 * means the last person who changed it.
 */

export type SaveState = { error?: string; ok?: boolean };

const refresh = () => {
  revalidatePath("/crm", "layout");
  revalidatePath("/clients", "layout");
};

/** What a unique-constraint failure was actually about. */
function duplicateField(e: unknown): string | null {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
    const target = e.meta?.target;
    if (Array.isArray(target)) return target.join(", ");
    if (typeof target === "string") return target;
    return "that value";
  }
  return null;
}

const ACCOUNT_TYPES = [
  "PROSPECT",
  "CURRENT_CUSTOMER",
  "PREVIOUS_CUSTOMER",
  "PARTNER",
  "COMPETITOR",
] as const;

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

// ------------------------------------------------------------------ accounts

export async function saveAccountAction(
  _prev: SaveState,
  form: FormData,
): Promise<SaveState> {
  const user = await requireUser();

  const id = text(form.get("id"));
  const name = required(form.get("name"));
  if (!name) return { error: "An account needs a name." };

  const parentId = relation(form.get("parentId"));
  if (id && parentId === id) {
    // Cheap to do and impossible to undo from the UI if it lands: the
    // account page walks parents, so a self-parent is an infinite page.
    return { error: "An account can't be its own parent." };
  }

  const data = {
    name,
    legalName: text(form.get("legalName")),
    accountType: choice(form.get("accountType"), ACCOUNT_TYPES, "PROSPECT"),
    partnerId: relation(form.get("partnerId")),
    ownerId: relation(form.get("ownerId")),
    parentId,
    industry: text(form.get("industry")),
    website: text(form.get("website")),
    linkedinUrl: text(form.get("linkedinUrl")),
    phone: text(form.get("phone")),
    description: text(form.get("description")),
    notes: text(form.get("notes")),
    employees: int(form.get("employees")),
    annualRevenue: decimal(form.get("annualRevenue")),
    xdrSize: int(form.get("xdrSize")),
    teamSize: int(form.get("teamSize")),
    technologyUsed: list(form.get("technologyUsed")),
    salesRoles: list(form.get("salesRoles")),
    funders: list(form.get("funders")),
    escalation: bool(form.get("escalation")),
    apolloStage: text(form.get("apolloStage")),
    implementationOwner: text(form.get("implementationOwner")),
    billingStreet: text(form.get("billingStreet")),
    billingCity: text(form.get("billingCity")),
    billingState: text(form.get("billingState")),
    billingPostalCode: text(form.get("billingPostalCode")),
    billingCountry: text(form.get("billingCountry")),
    // The unprefixed address columns are the shipping one; billing has its
    // own prefix. Named on the page rather than in the schema, which is a
    // wart worth a comment rather than a migration.
    street: text(form.get("street")),
    city: text(form.get("city")),
    state: text(form.get("state")),
    postalCode: text(form.get("postalCode")),
    country: text(form.get("country")),
    primaryContactId: relation(form.get("primaryContactId")),
    lastModifiedAt: new Date(),
  };

  let landing: string;
  try {
    if (id) {
      // Only what the user changed is written, and only if nobody else has
      // changed the same field since the form was opened. See lib/crm/edit.ts.
      const result = await applyEdit({
        table: db.client as unknown as EditableTable,
        id,
        specs: ACCOUNT_FIELDS,
        form,
        derive: (patch) => {
          if ("name" in patch && !patch.name) return { error: "An account needs a name." };
          if ("parentId" in patch && patch.parentId === id) {
            return { error: "An account can't be its own parent." };
          }
          return {};
        },
        stamp: () => ({ lastModifiedAt: new Date() }),
      });
      if (!result.ok) return { error: result.error };
      landing = `/crm/${id}`;
    } else {
      const created = await db.client.create({
        data: { ...data, createdById: user.id, firstSeenAt: new Date() },
      });
      landing = `/crm/${created.id}`;
    }
  } catch (e) {
    const field = duplicateField(e);
    if (field) {
      return {
        error: `Another account already uses that ${field === "name" ? "name" : field}. Names have to be unique — add the division or the city to tell them apart.`,
      };
    }
    throw e;
  }

  refresh();
  redirect(landing);
}

// ------------------------------------------------------------------ contacts

export async function saveContactAction(
  _prev: SaveState,
  form: FormData,
): Promise<SaveState> {
  const user = await requireUser();

  const id = text(form.get("id"));
  const lastName = required(form.get("lastName"));
  if (!lastName) return { error: "A contact needs at least a surname." };

  const reportsToId = relation(form.get("reportsToId"));
  if (id && reportsToId === id) {
    return { error: "A contact can't report to themselves." };
  }

  const data = {
    firstName: text(form.get("firstName")),
    lastName,
    clientId: relation(form.get("clientId")),
    title: text(form.get("title")),
    email: text(form.get("email"))?.toLowerCase() ?? null,
    phone: text(form.get("phone")),
    mobile: text(form.get("mobile")),
    fax: text(form.get("fax")),
    department: text(form.get("department")),
    reportsToId,
    linkedinUrl: text(form.get("linkedinUrl")),
    street: text(form.get("street")),
    city: text(form.get("city")),
    state: text(form.get("state")),
    postalCode: text(form.get("postalCode")),
    country: text(form.get("country")),
    notes: text(form.get("notes")),
    description: text(form.get("description")),
    leadSource: text(form.get("leadSource")),
    referralLeadSource: text(form.get("referralLeadSource")),
    noLongerHere: bool(form.get("noLongerHere")),
    optedOutOfEmail: bool(form.get("optedOutOfEmail")),
    ownerId: relation(form.get("ownerId")),
    lastModifiedById: user.id,
    lastModifiedAt: new Date(),
  };

  let landing: string;
  if (id) {
    const result = await applyEdit({
      table: db.contact as unknown as EditableTable,
      id,
      specs: CONTACT_FIELDS,
      form,
      derive: (patch) => {
        if ("lastName" in patch && !patch.lastName) {
          return { error: "A contact needs at least a surname." };
        }
        if ("reportsToId" in patch && patch.reportsToId === id) {
          return { error: "A contact can't report to themselves." };
        }
        if (typeof patch.email === "string") patch.email = patch.email.toLowerCase();
        return {};
      },
      stamp: () => ({ lastModifiedById: user.id, lastModifiedAt: new Date() }),
    });
    if (!result.ok) return { error: result.error };
    landing = `/crm/contacts/${id}`;
  } else {
    const created = await db.contact.create({
      data: { ...data, createdById: user.id, firstSeenAt: new Date() },
    });
    landing = `/crm/contacts/${created.id}`;
  }

  refresh();
  redirect(landing);
}

// --------------------------------------------------------------------- deals

export async function saveDealAction(
  _prev: SaveState,
  form: FormData,
): Promise<SaveState> {
  const user = await requireUser();

  const id = text(form.get("id"));
  const name = required(form.get("name"));
  const clientId = relation(form.get("clientId"));
  if (!name) return { error: "A deal needs a name." };
  if (!id && !clientId) {
    // The relation is required in the schema, so this would be a database
    // error rather than a message. Said plainly instead. On an edit an
    // unchanged account is simply kept; applyEdit refuses an explicit clear.
    return { error: "Choose the account this deal belongs to." };
  }

  const stage = choice(form.get("stage"), STAGES, "QUALIFICATION");
  const flags = stageFlags(stage);
  const typedProbability = percent(form.get("probability"));

  const data = {
    name,
    clientId,
    stage,
    ...flags,
    type: choice(form.get("type"), ["DIRECT", "PARTNER"] as const, "DIRECT"),
    amount: decimal(form.get("amount")),
    hoursSold: decimal(form.get("hoursSold")),
    closeDate: date(form.get("closeDate")),
    // Left empty on a closed deal, the stage answers it. Left empty on an
    // open one it stays empty, because that is a judgement nobody has made.
    probability: typedProbability ?? defaultProbability(stage),
    forecastCategory: text(form.get("forecastCategory")),
    partnerId: relation(form.get("partnerId")),
    businessType: text(form.get("businessType")),
    leadSource: text(form.get("leadSource")),
    paymentTerms: text(form.get("paymentTerms")),
    nextStep: text(form.get("nextStep")),
    description: text(form.get("description")),
    lostReason: text(form.get("lostReason")),
    lostReasonDetail: text(form.get("lostReasonDetail")),
    customScopeDetail: text(form.get("customScopeDetail")),
    futurePhaseNotes: text(form.get("futurePhaseNotes")),
    billingNotes: text(form.get("billingNotes")),
    projectStartDate: date(form.get("projectStartDate")),
    projectCompletionDate: date(form.get("projectCompletionDate")),
    projectDuration: int(form.get("projectDuration")),
    subcontract: bool(form.get("subcontract")),
    partnerHold: bool(form.get("partnerHold")),
    performancePulse: bool(form.get("performancePulse")),
    invoiceSentAt: date(form.get("invoiceSentAt")),
    invoiceSentBeforeOneSpace: bool(form.get("invoiceSentBeforeOneSpace")),
    invoicePaidAt: date(form.get("invoicePaidAt")),
    csatScore: int(form.get("csatScore")),
    isSql: bool(form.get("isSql")),
    sqlDate: date(form.get("sqlDate")),
    dealLength: int(form.get("dealLength")),
    auditCompleted: bool(form.get("auditCompleted")),
    auditCompletedDate: date(form.get("auditCompletedDate")),
    threeMonthAuditDate: date(form.get("threeMonthAuditDate")),
    contractRef: text(form.get("contractRef")),
    syncedQuoteRef: text(form.get("syncedQuoteRef")),
    campaignSourceRef: text(form.get("campaignSourceRef")),
    ownerId: relation(form.get("ownerId")),
    leadConsultantId: relation(form.get("leadConsultantId")),
    secondaryConsultantId: relation(form.get("secondaryConsultantId")),
    primaryContactId: relation(form.get("primaryContactId")),
    billingContactId: relation(form.get("billingContactId")),
    partnerAeId: relation(form.get("partnerAeId")),
    lastModifiedById: user.id,
    lastModifiedAt: new Date(),
  };

  let landing: string;
  if (id) {
    const result = await applyEdit({
      table: db.deal as unknown as EditableTable,
      id,
      specs: DEAL_FIELDS,
      form,
      derive: (patch, current) => {
        if ("name" in patch && !patch.name) return { error: "A deal needs a name." };
        if ("clientId" in patch && !patch.clientId) {
          return { error: "Choose the account this deal belongs to." };
        }
        const extra: Record<string, unknown> = {};
        const nextStage = (patch.stage ?? current.stage) as string;
        if ("stage" in patch) {
          // Won and closed follow the stage, and "stage last changed" moves
          // only when the stage actually did.
          Object.assign(extra, stageFlags(nextStage));
          extra.lastStageChangeAt = new Date();
        }
        // Left empty on a closed deal, the stage answers it - the same rule
        // as creating one, applied only when the stage or the odds changed.
        const probabilityEmpty =
          "probability" in patch ? patch.probability === null : current.probability === null;
        if (("stage" in patch || "probability" in patch) && probabilityEmpty) {
          extra.probability = defaultProbability(nextStage);
        }
        return { extra };
      },
      stamp: () => ({ lastModifiedById: user.id, lastModifiedAt: new Date() }),
    });
    if (!result.ok) return { error: result.error };
    landing = `/crm/deals/${id}`;
  } else {
    const created = await db.deal.create({
      data: {
        ...data,
        // Checked above: a new deal can't be created without an account.
        clientId: clientId as string,
        createdById: user.id,
        firstSeenAt: new Date(),
        lastStageChangeAt: new Date(),
      },
    });
    landing = `/crm/deals/${created.id}`;
  }

  refresh();
  redirect(landing);
}

// ---------------------------------------------------------------- deal lines

export async function saveLineAction(
  _prev: SaveState,
  form: FormData,
): Promise<SaveState> {
  const user = await requireUser();

  const id = text(form.get("id"));
  const dealId = relation(form.get("dealId"));
  if (!dealId) return { error: "A product line has to belong to a deal." };

  const productId = relation(form.get("productId"));
  const typedName = text(form.get("productName"));
  if (!productId && !typedName) {
    return { error: "Choose a product, or type what was sold." };
  }

  const quantity = decimal(form.get("quantity"));
  const unitPrice = decimal(form.get("unitPrice"));
  const typedTotal = decimal(form.get("totalPrice"));

  // Quantity times price, unless somebody typed a total that disagrees - in
  // which case theirs wins. A discount applied at the line rather than the
  // unit is real, and recomputing over it would quietly erase it.
  const totalPrice =
    typedTotal ?? (quantity !== null && unitPrice !== null ? quantity * unitPrice : null);

  const data = {
    dealId,
    productId,
    productName: typedName,
    productCode: text(form.get("productCode")),
    quantity,
    unitPrice,
    totalPrice,
    listPrice: decimal(form.get("listPrice")),
    serviceDate: date(form.get("serviceDate")),
    description: text(form.get("description")),
    lastModifiedById: user.id,
    lastModifiedAt: new Date(),
  };

  let landing: string;
  if (id) {
    await db.dealProduct.update({ where: { id }, data });
    landing = `/crm/lines/${id}`;
  } else {
    const created = await db.dealProduct.create({
      data: { ...data, createdById: user.id, firstSeenAt: new Date() },
    });
    landing = `/crm/lines/${created.id}`;
  }

  refresh();
  redirect(landing);
}

/**
 * Remove a product line from a deal.
 *
 * The only delete here. A line is a row on an order form and removing one is
 * routine; deleting an account, a contact or a deal is not, and nothing on
 * these pages offers it - a deal that shouldn't be counted gets a stage, not
 * a grave.
 */
export async function deleteLineAction(
  _prev: SaveState,
  form: FormData,
): Promise<SaveState> {
  await requireUser();

  const id = text(form.get("id"));
  if (!id) return { error: "Nothing to remove." };

  const line = await db.dealProduct.findUnique({
    where: { id },
    select: { dealId: true },
  });
  if (!line) return { error: "That line has already gone." };

  await db.dealProduct.delete({ where: { id } });
  refresh();
  redirect(`/crm/deals/${line.dealId}`);
}

// --------------------------------------------------------------- stage moves

/**
 * Move a deal to a stage, from the path on its own page.
 *
 * Its own action rather than a trip through the whole deal form, because a
 * stage change is one decision and should cost one decision's worth of
 * effort - but it is not a small write. Won and lost follow from it,
 * probability follows from it when it closes, and the date it last moved is
 * what "stage last changed" means.
 *
 * Probability is only touched when the deal closes. A closed deal is 100 or
 * 0 and there is nothing to argue about; an open one's odds are somebody's
 * judgement, and walking a deal from Discovery to Proposal is no reason to
 * overwrite it.
 */
export async function setDealStageAction(
  _prev: SaveState,
  form: FormData,
): Promise<SaveState> {
  const user = await requireUser();

  const id = text(form.get("id"));
  if (!id) return { error: "Which deal?" };

  const stage = choice(form.get("stage"), STAGES, "QUALIFICATION");
  const lostReason = text(form.get("lostReason"));

  const before = await db.deal.findUnique({
    where: { id },
    select: { stage: true, probability: true },
  });
  if (!before) return { error: "That deal has gone." };

  if (before.stage === stage && !lostReason) {
    // Already there. Not an error, and not worth a write that would move
    // "stage last changed" to today for no reason.
    return { ok: true };
  }

  const flags = stageFlags(stage);
  const closing = flags.isClosed;

  await db.deal.update({
    where: { id },
    data: {
      stage,
      ...flags,
      ...(closing ? { probability: defaultProbability(stage) } : {}),
      // Only when moving to lost, and only when something was typed - so
      // reopening a deal doesn't strip the reason it was lost last time.
      ...(stage === "CLOSED_LOST" && lostReason ? { lostReason } : {}),
      ...(before.stage !== stage ? { lastStageChangeAt: new Date() } : {}),
      lastModifiedById: user.id,
      lastModifiedAt: new Date(),
    },
  });

  refresh();
  revalidatePath(`/crm/deals/${id}`);
  return { ok: true };
}

// ------------------------------------------------------- contacts on a deal

/**
 * Put somebody on a deal, as Salesforce's Contact Roles does.
 *
 * Either a contact already on the account, or a new one typed here. Making
 * people leave the deal to create a contact and come back is how a billing
 * contact ends up in an email thread instead of the CRM.
 *
 * Naming the role "Billing Contact" also sets the deal's billing contact
 * field, because those are the same fact and nobody should say it twice. A
 * billing contact recorded in one of two places is the one the invoice
 * misses.
 */
export async function addDealContactAction(
  _prev: SaveState,
  form: FormData,
): Promise<SaveState> {
  const user = await requireUser();

  const dealId = text(form.get("dealId"));
  if (!dealId) return { error: "No deal to add them to." };

  const deal = await db.deal.findUnique({
    where: { id: dealId },
    select: { id: true, clientId: true },
  });
  if (!deal) return { error: "That deal no longer exists." };

  const role = text(form.get("role"));
  const isPrimary = bool(form.get("isPrimary"));

  let contactId = relation(form.get("contactId"));

  // Nobody picked an existing one, so they typed a new person.
  if (!contactId) {
    const fresh = cleanContact({
      firstName: text(form.get("firstName")),
      lastName: text(form.get("lastName")) ?? "",
      email: text(form.get("email")),
      title: text(form.get("title")),
      phone: text(form.get("phone")),
    });

    const problem = contactProblem(fresh);
    if (problem) return { error: problem };

    // Same person, already on the account. Reuse rather than make a second
    // row: duplicate contacts are the thing that makes a CRM untrustworthy,
    // and the email is the only identifier anybody actually types.
    const existing = fresh.email
      ? await db.contact.findFirst({
          where: { clientId: deal.clientId, email: fresh.email },
          select: { id: true },
        })
      : null;

    if (existing) {
      contactId = existing.id;
    } else {
      const created = await db.contact.create({
        data: {
          ...fresh,
          clientId: deal.clientId,
          createdById: user.id,
          lastModifiedById: user.id,
          lastModifiedAt: new Date(),
          firstSeenAt: new Date(),
        },
        select: { id: true },
      });
      contactId = created.id;
    }
  }

  const already = await db.dealContactRole.findFirst({
    where: { dealId, contactId },
    select: { id: true },
  });
  if (already) {
    return { error: "They're already on this deal. Remove the row first to change it." };
  }

  // One primary, like Salesforce. Demote whoever held it rather than leaving
  // two rows both claiming to be the main contact.
  if (isPrimary) {
    await db.dealContactRole.updateMany({
      where: { dealId, isPrimary: true },
      data: { isPrimary: false },
    });
  }

  await db.dealContactRole.create({
    data: { dealId, contactId, role, isPrimary },
  });

  const alsoOnDeal: { billingContactId?: string; primaryContactId?: string } = {};
  if (isBillingRole(role)) alsoOnDeal.billingContactId = contactId;
  if (isPrimary) alsoOnDeal.primaryContactId = contactId;
  if (Object.keys(alsoOnDeal).length) {
    await db.deal.update({ where: { id: dealId }, data: alsoOnDeal });
  }

  revalidatePath(`/crm/deals/${dealId}`, "layout");
  return { ok: true };
}

/**
 * Take somebody off a deal.
 *
 * The contact itself is left alone — they still work there, and deleting a
 * person because they came off one opportunity would lose every other deal
 * they are on. Only the role goes.
 */
export async function removeDealContactAction(form: FormData) {
  await requireUser();

  const id = text(form.get("id"));
  if (!id) return;

  const row = await db.dealContactRole.findUnique({
    where: { id },
    select: { dealId: true, contactId: true },
  });
  if (!row) return;

  await db.dealContactRole.delete({ where: { id } });

  // The deal's own fields pointed at this person because of this role, so
  // they go with it. A billing contact nobody is on the deal any more is
  // worse than a blank: it reads as checked.
  const deal = await db.deal.findUnique({
    where: { id: row.dealId },
    select: { billingContactId: true, primaryContactId: true },
  });
  const clear: { billingContactId?: null; primaryContactId?: null } = {};
  if (deal?.billingContactId && deal.billingContactId === row.contactId) {
    clear.billingContactId = null;
  }
  if (deal?.primaryContactId && deal.primaryContactId === row.contactId) {
    clear.primaryContactId = null;
  }
  if (Object.keys(clear).length) {
    await db.deal.update({ where: { id: row.dealId }, data: clear });
  }

  revalidatePath(`/crm/deals/${row.dealId}`, "layout");
}

// -------------------------------------------------------------- cloning

/**
 * Clone an opportunity, products and contact roles included.
 *
 * Carry-by-default: everything on the deal comes across except the fields
 * `RESET` names — its identity, its outcome, how far it had got, and the
 * references pointing at its paperwork elsewhere. A field added to the
 * schema next year describes the engagement too, and follows it without
 * anybody having to remember this function.
 *
 * The clone opens at the first stage, not closed and not won. A clone that
 * arrived Closed Won would add its amount to the closed-business dashboard
 * the moment it was created, and nobody checks a total that went up.
 *
 * Files are deliberately left behind: they are the signed paperwork for the
 * term that just ended, and a renewal carrying the old SOW is worse than an
 * empty list.
 */
export async function cloneDealAction(formData: FormData) {
  const user = await requireUser();

  const id = text(formData.get("id"));
  if (!id) return;

  const source = await db.deal.findUnique({
    where: { id },
    include: {
      lines: true,
      contactRoles: true,
    },
  });
  if (!source) return;

  // Names aren't unique in the database, which is why the marker matters:
  // two identical rows in a pipeline list are a coin toss to open.
  const siblings = await db.deal.findMany({
    where: { clientId: source.clientId },
    select: { name: true },
  });

  const carried: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    // Relations come back as arrays from `include`; they are copied below.
    if (RESET.includes(key) || Array.isArray(value)) continue;
    carried[key] = value;
  }

  const stage = "QUALIFICATION" as const;
  const clone = await db.deal.create({
    data: {
      ...(carried as Prisma.DealUncheckedCreateInput),
      name: cloneName(source.name, siblings.map((s) => s.name)),
      stage,
      ...stageFlags(stage),
      probability: defaultProbability(stage),
      createdById: user.id,
      lastModifiedById: user.id,
      lastModifiedAt: new Date(),
    },
    select: { id: true },
  });

  if (source.lines.length > 0) {
    await db.dealProduct.createMany({
      data: source.lines.map((l) => ({
        dealId: clone.id,
        productId: l.productId,
        productName: l.productName,
        productCode: l.productCode,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        totalPrice: l.totalPrice,
        listPrice: l.listPrice,
        description: l.description,
        // Not serviceDate: that was when the old term was delivered. And not
        // sfdcId, which is unique and belongs to the line it came from.
        createdById: user.id,
      })),
    });
  }

  if (source.contactRoles.length > 0) {
    await db.dealContactRole.createMany({
      data: source.contactRoles.map((r) => ({
        dealId: clone.id,
        contactId: r.contactId,
        role: r.role,
        isPrimary: r.isPrimary,
      })),
    });
  }

  revalidatePath("/crm/deals", "layout");
  // Straight to the form, the way Salesforce's own Clone does: a renewal
  // always needs a close date and usually a new name, and landing on a
  // read-only page leaves somebody to go and find the Edit button.
  redirect(`/crm/deals/${clone.id}/edit`);
}
