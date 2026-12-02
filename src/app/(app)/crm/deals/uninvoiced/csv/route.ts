import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { loadUninvoiced } from "@/lib/crm/uninvoiced-data";
import {
  asAgeBucket,
  asHoldFilter,
  asSince,
  buildUninvoiced,
  toCsv,
} from "@/lib/crm/uninvoiced";

export const dynamic = "force-dynamic";

/** The Not invoiced report as a spreadsheet: same parameters, same rows, same order. */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return new NextResponse("Sign in to download this.", { status: 401 });
  }

  const url = new URL(request.url);
  const get = (k: string) => url.searchParams.get(k) ?? undefined;

  const since = asSince(get("since"));
  const report = buildUninvoiced(await loadUninvoiced(since), {
    hold: asHoldFilter(get("hold")),
    owner: get("owner"),
    type: get("type"),
    age: asAgeBucket(get("age")),
  });

  const stamp = new Date().toISOString().slice(0, 10);

  return new NextResponse(toCsv(report.rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="onespace-not-invoiced-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
