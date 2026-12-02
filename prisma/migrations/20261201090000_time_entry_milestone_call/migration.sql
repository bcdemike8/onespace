-- The milestone call a piece of time was for, when it was logged against one
-- from a meeting ("Engage – Kickoff Call"). A label on the entry: no task is
-- made or completed. Adds a column; changes no data.
-- AlterTable
ALTER TABLE "TimeEntry" ADD COLUMN     "milestoneCall" TEXT;
