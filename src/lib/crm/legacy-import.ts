/**
 * The original Salesforce importer is retired.
 *
 * It loaded the September 2026 export, and it can't be used again safely:
 * every step rewrites every field it maps - blanks included - on every
 * record it recognises. Run today, it would put stages, amounts, owners,
 * contacts and the account a deal belongs to back to what Salesforce held,
 * recreate product lines and contact roles people have since removed, and
 * reset "last modified" to Salesforce's dates, which erases the evidence of
 * what was changed in OneSpace.
 *
 * Recovering missing Salesforce history is a separate, reviewed process that
 * fills gaps and never overwrites (see the OneSpace Recovery Plan).
 *
 * The code stays, for reference and because it documents how the migration
 * was done. Every import function calls assertLegacyImportAllowed() before
 * it reads anything, so no page, action, script or future caller can run it
 * by accident. The web app never runs it at all. A terminal run against a
 * disposable copy of the database is possible only with an environment
 * variable whose value spells out what it does.
 */

export const LEGACY_IMPORT_FLAG = "ONESPACE_ALLOW_LEGACY_SFDC_IMPORT";
export const LEGACY_IMPORT_UNLOCK = "i-understand-this-overwrites-onespace-data";

export const LEGACY_IMPORT_RETIRED_MESSAGE =
  "The Salesforce importer is retired. Re-running it would overwrite information that has been entered or corrected in OneSpace since the migration. Missing Salesforce history is recovered through the reviewed recovery process instead.";

export class LegacyImportDisabledError extends Error {
  constructor() {
    super(LEGACY_IMPORT_RETIRED_MESSAGE);
    this.name = "LegacyImportDisabledError";
  }
}

/** True only when the unlock value is set exactly. Never in the running web app. */
export function legacyImportAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env[LEGACY_IMPORT_FLAG] === LEGACY_IMPORT_UNLOCK;
}

export function assertLegacyImportAllowed(
  env: Record<string, string | undefined> = process.env,
): void {
  if (!legacyImportAllowed(env)) throw new LegacyImportDisabledError();
}
