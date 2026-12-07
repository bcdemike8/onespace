-- When the Zoom sync first matched a meeting to a Zoom call.
--
-- "Too old to write up" used to be judged whenever the sync next looked at a
-- call, so a recent call the sync didn't reach in time aged out of the window
-- and was marked as passed over for good. It is now judged as of the moment
-- the call was first seen. Left null here: the sync fills it in on its next
-- pass (src/lib/zoom/retry.ts, legacySeen).

ALTER TABLE "onespace"."Meeting" ADD COLUMN "zoomSeenAt" TIMESTAMP(3);

-- Failed readings in a row. A call whose reading kept failing used to be
-- tried every six hours with no end; it now gets a few tries, further apart
-- each time, and then the sync stops and says why on the call.
ALTER TABLE "onespace"."Meeting" ADD COLUMN "transcriptAttempts" INTEGER NOT NULL DEFAULT 0;
