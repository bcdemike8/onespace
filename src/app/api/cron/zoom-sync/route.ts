import { NextResponse } from "next/server";
import { checkCronSecret } from "@/lib/cron-auth";
import { zoomConfigured } from "@/lib/zoom/client";
import { syncZoom } from "@/lib/zoom/sync";
import { nextTurn, turnFrom } from "@/lib/cron-people";

export const dynamic = "force-dynamic";

// Reads Zoom: real call lengths, calls that never hit a calendar, and the
// commitments inside the transcripts. Same shared secret as the other jobs.


async function run(request: Request) {
  const auth = checkCronSecret(request);
  if (!auth.ok) {
    // The reason, not just the refusal. This is the line somebody reads in a
    // cron log at midnight, and "Not authorised" told them nothing.
    return NextResponse.json({ error: auth.reason }, { status: 401 });
  }
  if (!zoomConfigured()) {
    return NextResponse.json(
      { error: "Zoom isn't connected: ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID and ZOOM_CLIENT_SECRET aren't all set." },
      { status: 503 },
    );
  }

  try {
    // One person per request, like the calendar and mail. Everybody in one
    // request meant every call of every person was walked before - and on
    // the same clock as - any reading, so the people the walk reached last
    // were never read at all. The caller asks for the same person again
    // while their transcriptsLeft is above nought, then moves on.
    const { after, skip } = turnFrom(request);
    const turn = await nextTurn(after, skip);
    if (!turn.person) {
      return NextResponse.json({
        done: true,
        people: 0,
        seen: 0,
        transcripts: 0,
        transcriptsLeft: 0,
        commitments: 0,
        skipped: turn.skipped,
      });
    }

    const result = await syncZoom({ userId: turn.person.id, background: true });

    // 200 even when one call failed: the run worked, and the body names
    // what it couldn't read. A 500 would make Railway retry the whole thing.
    return NextResponse.json({
      ...result,
      // The sync's own count of calls passed over for having no client;
      // `skipped` here is the walk's, people stepped over.
      noClient: result.skipped,
      person: turn.person,
      more: turn.more,
      skipped: turn.skipped,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("Zoom sync failed:", e);
    return NextResponse.json(
      {
        error: "The Zoom sync failed before it read anything.",
        detail:
          message
            .split("\n")
            .map((line) => line.trim())
            .find(Boolean) ?? "No detail available.",
      },
      { status: 500 },
    );
  }
}

export const GET = run;
export const POST = run;
