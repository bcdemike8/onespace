import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { loadProjectsWithoutDeal } from "@/lib/projects-without-deal-data";
import {
  asBillingFilter,
  asDirection,
  asSortKey,
  asStatusFilter,
  byOwner,
  sortProjects,
  toCsv,
} from "@/lib/projects-without-deal";

export const dynamic = "force-dynamic";

/** Projects without a deal as a spreadsheet: same filters, same rows, same order. */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return new NextResponse("Sign in to download this.", { status: 401 });
  }

  const url = new URL(request.url);
  const get = (k: string) => url.searchParams.get(k) ?? undefined;
  const sort = asSortKey(get("sort"));

  const loaded = await loadProjectsWithoutDeal({
    status: asStatusFilter(get("status")),
    billing: asBillingFilter(get("billing")),
    q: get("q"),
  });
  const rows = sortProjects(byOwner(loaded, get("owner")), sort, asDirection(get("dir"), sort));

  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(toCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="onespace-projects-without-deal-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
