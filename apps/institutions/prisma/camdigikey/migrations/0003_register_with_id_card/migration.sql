-- A CamDigiKey account is opened with a national ID card. A card issued through Root Record (national_id.issued)
-- keeps the holder's root record id, so the account opened with it is linked to the birth record.
-- Young people no longer get an account without an ID card: run `pnpm db:reset` to drop the old seeded ones.
-- AlterTable
ALTER TABLE "kyc_identity" ADD COLUMN     "root_record_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "kyc_identity_root_record_id_key" ON "kyc_identity"("root_record_id");
