-- Confirmed Flow 1. MoI keeps the birth signal as an "unclaimed notice", the parent's own draft
-- (DRAFT_UNSUBMITTED), the informant's confirmation at submission and the evidence of the notice it used, the clerk's
-- changes for the one re-confirmation, and the consent requests the citizen portal captures (moved out of the portal,
-- which keeps no personal data).

-- AlterTable
ALTER TABLE "registration" ADD COLUMN "confirmation_method" TEXT,
ADD COLUMN     "confirmation_ref" TEXT,
ADD COLUMN     "submitted_at" TIMESTAMP(3),
ADD COLUMN     "evidence" JSONB,
ADD COLUMN     "notice_version" INTEGER,
ADD COLUMN     "notice_hash" TEXT,
ADD COLUMN     "confirmed_snapshot" JSONB,
ADD COLUMN     "clerk_changes" JSONB,
ADD COLUMN     "reconfirmation" JSONB,
ADD COLUMN     "approved_at" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "registration_confirmation_ref_key" ON "registration"("confirmation_ref");

-- CreateTable
CREATE TABLE "birth_signal" (
    "notice_ref" TEXT NOT NULL,
    "residence_commune_code" TEXT NOT NULL,
    "birth_date" DATE NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimed_at" TIMESTAMP(3),
    "registration_id" TEXT,
    "reminder_sent_at" TIMESTAMP(3),
    "reminder_channel" TEXT,

    CONSTRAINT "birth_signal_pkey" PRIMARY KEY ("notice_ref")
);

-- CreateIndex
CREATE INDEX "birth_signal_residence_commune_code_idx" ON "birth_signal"("residence_commune_code");

-- CreateTable
CREATE TABLE "consent_request" (
    "id" TEXT NOT NULL,
    "requester_member" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "fields" TEXT[],
    "subject_root_record_id" TEXT NOT NULL,
    "subject_name_kh" TEXT,
    "subject_name_latin" TEXT,
    "subject_date_of_birth" TEXT,
    "approver_rule" TEXT,
    "guardian_nids" TEXT[],
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "approver_account_id" TEXT,
    "approver_name" TEXT,
    "approver_role" TEXT,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consent_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consent" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "token" TEXT,
    "collected_at" TIMESTAMP(3),
    "issued_at" TIMESTAMP(3) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "consent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "consent_request_subject_root_record_id_idx" ON "consent_request"("subject_root_record_id");

-- CreateIndex
CREATE UNIQUE INDEX "consent_request_id_key" ON "consent"("request_id");

-- AddForeignKey
ALTER TABLE "consent" ADD CONSTRAINT "consent_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "consent_request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Move the consent requests and consents the portal held (if the portal schema exists yet: on a fresh database the
-- portal is migrated after MoI and has nothing to move). The portal's own migration then drops its copies.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'portal' AND table_name = 'consent_request') THEN
    INSERT INTO "moi"."consent_request" ("id", "requester_member", "purpose", "fields", "subject_root_record_id", "subject_name_kh",
      "subject_name_latin", "subject_date_of_birth", "approver_rule", "guardian_nids", "status", "approver_account_id", "approver_name",
      "approver_role", "decided_at", "created_at")
    SELECT r."id", r."requester_member", r."purpose", r."fields", r."subject_root_record_id", r."subject_name_kh", r."subject_name_latin",
      r."subject_date_of_birth", r."approver_rule", r."guardian_nids", r."status", r."approver_user_id", u."name_latin", r."approver_role",
      r."decided_at", r."created_at"
    FROM "portal"."consent_request" r LEFT JOIN "portal"."user" u ON u."id" = r."approver_user_id"
    ON CONFLICT ("id") DO NOTHING;
    INSERT INTO "moi"."consent" ("id", "request_id", "token_hash", "token", "collected_at", "issued_at", "expires_at", "revoked_at")
    SELECT "id", "request_id", "token_hash", "token", "collected_at", "issued_at", "expires_at", "revoked_at" FROM "portal"."consent"
    ON CONFLICT ("id") DO NOTHING;
  END IF;
END $$;
