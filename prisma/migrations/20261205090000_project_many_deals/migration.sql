-- A project can carry several deals (one engagement billed as a deal a month).
-- A deal still has at most one project. Swaps the unique index on
-- Deal.projectId for a plain one; changes no data.
-- DropIndex
DROP INDEX "Deal_projectId_key";

-- CreateIndex
CREATE INDEX "Deal_projectId_idx" ON "Deal"("projectId");
