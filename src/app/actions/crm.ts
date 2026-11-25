"use server";

import type { StepReport } from "@/lib/crm/import";
import { LEGACY_IMPORT_RETIRED_MESSAGE } from "@/lib/crm/legacy-import";

export type CrmImportState = {
  error?: string;
  report?: StepReport;
};

/**
 * RETIRED. This used to load one Salesforce object from an uploaded CSV.
 *
 * Kept only so that a page opened before the importer was retired gets a
 * clear answer instead of a missing-action error. It refuses every request,
 * before reading the form or checking who is asking - there is nothing it
 * will do for anyone - and never loads the importer. Every import function
 * also refuses on its own (lib/crm/legacy-import.ts), so this is not the
 * only lock.
 */
export async function importSfdcAction(
  _prev: CrmImportState,
  _formData: FormData,
): Promise<CrmImportState> {
  return { error: LEGACY_IMPORT_RETIRED_MESSAGE };
}
