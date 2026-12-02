-- Protect a client's history from being deleted with it.
--
-- Before: deleting a client (an account) CASCADEd to its deals - and from
-- the deals to their product lines, contact roles and files - and SET NULL
-- on its contacts, projects and child accounts. The app's delete check
-- predated the CRM and counted none of those.
--
-- After: the database refuses to delete a client while any deal, contact,
-- project or child account still references it. The app checks first and
-- explains (src/lib/crm/deletion.ts); this is the backstop for a bug or a
-- hand-written statement.
--
-- Changes constraint rules only. No rows, columns or values are touched, and
-- every existing row already satisfies the new constraints.
--
-- NOTE: Railway runs `prisma migrate deploy` on every web start
-- (scripts/start.mjs), so this applies automatically on the first deploy
-- that includes it. Take a backup before that deploy.

-- DropForeignKey
ALTER TABLE "Client" DROP CONSTRAINT "Client_parentId_fkey";

-- DropForeignKey
ALTER TABLE "Contact" DROP CONSTRAINT "Contact_clientId_fkey";

-- DropForeignKey
ALTER TABLE "Deal" DROP CONSTRAINT "Deal_clientId_fkey";

-- DropForeignKey
ALTER TABLE "Project" DROP CONSTRAINT "Project_clientId_fkey";

-- AddForeignKey
ALTER TABLE "Client" ADD CONSTRAINT "Client_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

