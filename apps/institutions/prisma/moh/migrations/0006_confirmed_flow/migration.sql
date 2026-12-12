-- Confirmed Flow 1: the hospital keeps the notice and sends MoI only a birth signal (ref, residence commune, birth
-- date). MoI pulls the notice by its reference on each preview; the hospital alone corrects it, on a parent's report.

-- AlterTable
ALTER TABLE "birth_notification" ADD COLUMN "reference" TEXT,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "signalled_at" TIMESTAMP(3),
ADD COLUMN     "reminder_sent_at" TIMESTAMP(3),
ADD COLUMN     "reminder_channel" TEXT,
ALTER COLUMN "proposed_last_name_kh" DROP NOT NULL,
ALTER COLUMN "proposed_first_name_kh" DROP NOT NULL,
ALTER COLUMN "proposed_last_name_en" DROP NOT NULL,
ALTER COLUMN "proposed_first_name_en" DROP NOT NULL;

-- The reference was computed from the id until now: keep the same one on existing slips.
UPDATE "birth_notification" SET "reference" = 'BN-' || UPPER(SUBSTRING(REPLACE("id", '-', '') FROM 1 FOR 8));
ALTER TABLE "birth_notification" ALTER COLUMN "reference" SET NOT NULL;

-- A pulled notice is no longer a state: MoI pulls on every view. Claimed = a parent submitted the request.
UPDATE "birth_notification" SET "status" = 'RECORDED' WHERE "status" = 'PULLED_BY_MOI';
ALTER TABLE "birth_notification" DROP COLUMN "pulled_at";

-- CreateIndex
CREATE UNIQUE INDEX "birth_notification_reference_key" ON "birth_notification"("reference");
CREATE INDEX "birth_notification_mother_nid_idx" ON "birth_notification"("mother_nid");

-- CreateTable
CREATE TABLE "notice_correction_request" (
    "id" TEXT NOT NULL,
    "notification_id" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "requested_by_nid" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "old_value" TEXT,
    "new_value" TEXT,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notice_correction_request_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notice_correction_request_notification_id_idx" ON "notice_correction_request"("notification_id");

-- AddForeignKey
ALTER TABLE "notice_correction_request" ADD CONSTRAINT "notice_correction_request_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "birth_notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;
