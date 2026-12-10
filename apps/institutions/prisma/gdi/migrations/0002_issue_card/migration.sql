-- The ID office finishes a first-card application: height and visible marks are taken at the counter, then the
-- national ID register (MOI, via CamDX) assigns the number and the card is issued.
-- AlterTable
ALTER TABLE "id_application" ADD COLUMN     "card" JSONB,
ADD COLUMN     "distinguishing_marks" TEXT,
ADD COLUMN     "height_cm" INTEGER,
ADD COLUMN     "issued_at" TIMESTAMP(3),
ADD COLUMN     "nid" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "id_application_nid_key" ON "id_application"("nid");
