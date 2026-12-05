-- The Possible duplicates report. Adds when the account import last saw each
-- Salesforce account, and a log of merges done in OneSpace so each can be
-- undone. Changes no existing data.

-- AlterTable
ALTER TABLE "Client" ADD COLUMN "sfdcSeenAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ClientMerge" (
    "id" TEXT NOT NULL,
    "keptId" TEXT NOT NULL,
    "keptName" TEXT NOT NULL,
    "mergedId" TEXT NOT NULL,
    "mergedName" TEXT NOT NULL,
    "mergedSfdcId" TEXT,
    "snapshot" JSONB NOT NULL,
    "moved" JSONB NOT NULL,
    "filled" JSONB NOT NULL,
    "mergedById" TEXT,
    "mergedByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" TIMESTAMP(3),

    CONSTRAINT "ClientMerge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClientMerge_createdAt_idx" ON "ClientMerge"("createdAt");
