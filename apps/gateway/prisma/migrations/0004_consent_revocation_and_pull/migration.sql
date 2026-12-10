-- Consent revocation: CamDigiKey publishes consent.revoked; the gateway keeps the withdrawn token ids and refuses them.
-- Purpose binding: an ACL rule lists the purposes a consent token must name to be used on that service.
-- Pulling corrections: a holder-only service (no consent token; only members that hold the record, only fields held).

-- AlterTable
ALTER TABLE "acl_rule" ADD COLUMN     "purposes" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "service" ADD COLUMN     "holder_only" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "revoked_consent" (
    "consent_id" TEXT NOT NULL,
    "consent_request_id" TEXT NOT NULL,
    "requester_member" TEXT NOT NULL,
    "subject_root_record_id" TEXT,
    "revoked_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "revoked_consent_pkey" PRIMARY KEY ("consent_id")
);
