import { NextResponse } from "next/server";
import { getCurrentUser, isAdmin } from "@/lib/auth";
import { asGroupFilter, duplicatesCsv, findDuplicates } from "@/lib/crm/duplicates";
import { lastAccountsExport, loadDupAccounts } from "@/lib/crm/duplicates-data";

export const dynamic = "force-dynamic";

/**
 * The Possible duplicates report as a spreadsheet, for working through
 * alongside Salesforce: the same groups as the page, in the same order, with
 * each account's Salesforce id so it can be found in Salesforce's merge
 * screen.
 */
export async function GET(request: Request) {
  // Not requireAdmin: that redirects, and a login page saved as a .csv is a
  // confusing file to open.
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Sign in to download this.", { status: 401 });
  if (!isAdmin(user)) return new NextResponse("Only admins can download this.", { status: 403 });

  const filter = asGroupFilter(new URL(request.url).searchParams.get("show") ?? undefined);
  const [accounts, lastExport] = await Promise.all([loadDupAccounts(), lastAccountsExport()]);
  const groups = findDuplicates(accounts, lastExport).filter(
    (g) => filter === "all" || g.status === filter,
  );

  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(duplicatesCsv(groups), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="possible-duplicates-${date}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
