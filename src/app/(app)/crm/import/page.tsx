import { requireAdmin } from "@/lib/auth";
import { PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

/**
 * The Salesforce import, retired.
 *
 * This page used to upload the Salesforce export one object at a time. It
 * loaded the September 2026 export and must not run again: every step
 * rewrites every field it maps, blanks included, over whatever has been
 * entered in OneSpace since. The page stays so a bookmark explains itself.
 * The upload form is gone, the action behind it refuses every request, and
 * the import functions refuse on their own (lib/crm/legacy-import.ts).
 */
export default async function CrmImportPage() {
  await requireAdmin();

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Salesforce import retired"
        subtitle="The one-time migration from Salesforce is finished."
      />

      <div className="card p-4">
        <p className="text-sm leading-relaxed text-ink-700">
          The importer loaded the Salesforce export into OneSpace in September
          2026. It can&apos;t be run again: it would replace information people
          have entered or corrected in OneSpace since then - stages, amounts,
          owners, contacts, which account a deal belongs to - with what
          Salesforce held, including blanks.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink-700">
          Salesforce history that is missing from OneSpace is being recovered
          through a reviewed process that only fills gaps and never overwrites
          current values. Nothing on this page changes any data.
        </p>
      </div>
    </div>
  );
}
