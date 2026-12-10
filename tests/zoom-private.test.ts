import { test } from "node:test";
import assert from "node:assert/strict";
import { isPrivateCall, type PrivateEvent } from "@/lib/zoom/private";

const HOUR = 60 * 60_000;
const WINDOW = 4 * HOUR; // The Zoom sync's ID window.
const at = (iso: string) => new Date(iso);

const privateAt2: PrivateEvent = {
  googleId: "evt_private",
  zoomMeetingId: "89182007314",
  startsAt: at("2026-12-10T14:00:00Z"),
};

test("a call with the private meeting's Zoom id and nothing else is blocked", () => {
  assert.equal(
    isPrivateCall(
      { zoomMeetingId: "89182007314", startsAt: at("2026-12-10T14:03:00Z") },
      [privateAt2],
      null,
      WINDOW,
    ),
    true,
  );
});

test("a different Zoom id is not touched", () => {
  assert.equal(
    isPrivateCall(
      { zoomMeetingId: "84716344507", startsAt: at("2026-12-10T14:03:00Z") },
      [privateAt2],
      null,
      WINDOW,
    ),
    false,
  );
});

test("the same Zoom id days later is not touched", () => {
  assert.equal(
    isPrivateCall(
      { zoomMeetingId: "89182007314", startsAt: at("2026-12-12T14:00:00Z") },
      [privateAt2],
      null,
      WINDOW,
    ),
    false,
  );
});

test("a private entry with no Zoom link blocks nothing, however close", () => {
  // A private hold at 2 must not swallow a client call that starts at 2.
  assert.equal(
    isPrivateCall(
      { zoomMeetingId: "84716344507", startsAt: at("2026-12-10T14:00:00Z") },
      [{ ...privateAt2, zoomMeetingId: null }],
      null,
      WINDOW,
    ),
    false,
  );
});

test("a personal meeting room: the client call at 4 is kept, the private one at 2 isn't", () => {
  const clientRowAt4 = {
    googleId: "evt_client",
    zoomMeetingId: "89182007314",
    startsAt: at("2026-12-10T16:00:00Z"),
  };
  // The 4 o'clock sitting is nearer its own calendar entry.
  assert.equal(
    isPrivateCall(
      { zoomMeetingId: "89182007314", startsAt: at("2026-12-10T16:02:00Z") },
      [privateAt2],
      clientRowAt4,
      WINDOW,
    ),
    false,
  );
  // The 2 o'clock sitting is the private one's, even though the sync found
  // the 4 o'clock row within its window.
  assert.equal(
    isPrivateCall(
      { zoomMeetingId: "89182007314", startsAt: at("2026-12-10T14:01:00Z") },
      [privateAt2],
      clientRowAt4,
      WINDOW,
    ),
    true,
  );
});

test("a row matched only on the clock loses to the private meeting's Zoom id", () => {
  assert.equal(
    isPrivateCall(
      { zoomMeetingId: "89182007314", startsAt: at("2026-12-10T14:00:00Z") },
      [privateAt2],
      { googleId: "evt_other", zoomMeetingId: null, startsAt: at("2026-12-10T14:05:00Z") },
      WINDOW,
    ),
    true,
  );
});

test("a meeting accepted before it was marked private is still not read", () => {
  assert.equal(
    isPrivateCall(
      { zoomMeetingId: "11111111111", startsAt: at("2026-12-10T14:00:00Z") },
      [{ ...privateAt2, zoomMeetingId: null }],
      { googleId: "evt_private", zoomMeetingId: "11111111111", startsAt: privateAt2.startsAt },
      WINDOW,
    ),
    true,
  );
});
