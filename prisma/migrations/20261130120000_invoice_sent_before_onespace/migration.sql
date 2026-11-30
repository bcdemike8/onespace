-- A label for deals that were invoiced before OneSpace kept the date: the
-- "Sent before OneSpace" mark on the Not invoiced report and the deal page.
-- Adds a column defaulting to false; changes no data.
-- AlterTable
ALTER TABLE "Deal" ADD COLUMN     "invoiceSentBeforeOneSpace" BOOLEAN NOT NULL DEFAULT false;
