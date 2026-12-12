-- Birth certificate on request: the hospital keeps the notice (RECORDED) and MoI pulls it over CamDX when a parent
-- asks in the citizen portal (PULLED_BY_MOI). Nothing is pushed any more, so the push bookkeeping goes.
UPDATE "birth_notification" SET "status" = 'RECORDED' WHERE "status" IN ('RECEIVED', 'SENT_TO_MOI', 'MOI_UNREACHABLE');

-- AlterTable
ALTER TABLE "birth_notification" DROP COLUMN "last_error",
DROP COLUMN "moi_registration_id",
ADD COLUMN     "pulled_at" TIMESTAMP(3),
ALTER COLUMN "status" SET DEFAULT 'RECORDED';
