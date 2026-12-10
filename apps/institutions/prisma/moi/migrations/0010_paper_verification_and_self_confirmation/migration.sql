-- Paper certificates: the legacy document type, the issuing commune's register-book check and the commune that
-- created the draft (a draft without a matching check is NEEDS_VERIFICATION). Any clerk-started draft can carry the
-- person's own ID number: from 15, with a card, only they confirm in CamDigiKey.

-- AlterTable
ALTER TABLE "registration" ADD COLUMN     "created_by_commune_code" TEXT,
ADD COLUMN     "paper_legacy_type" TEXT,
ADD COLUMN     "register_book_check" JSONB,
ADD COLUMN     "subject_id_number" TEXT;
