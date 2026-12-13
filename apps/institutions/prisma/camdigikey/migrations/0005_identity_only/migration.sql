-- CamDigiKey becomes identity only (eKYC). Consent requests, consents and birth confirmations move to the citizen
-- portal (schema "portal"), which signs consent tokens itself.

-- DropForeignKey
ALTER TABLE "consent_request" DROP CONSTRAINT "consent_request_approver_user_id_fkey";

-- DropForeignKey
ALTER TABLE "consent" DROP CONSTRAINT "consent_request_id_fkey";

-- DropTable
DROP TABLE "consent_request";

-- DropTable
DROP TABLE "consent";

-- DropTable
DROP TABLE "pending_confirmation";

