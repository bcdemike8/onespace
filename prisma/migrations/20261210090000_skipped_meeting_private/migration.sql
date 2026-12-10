-- Private calendar events are no longer imported.
--
-- The calendar sync records each one it passes over as a SkippedMeeting with
-- code "private" - titled "Private meeting", with no guests, because admins
-- can read that list. This is the Zoom id from its invite, which is how the
-- Zoom sync knows to leave that call, and its transcript, alone as well.

ALTER TABLE "onespace"."SkippedMeeting" ADD COLUMN "zoomMeetingId" TEXT;
