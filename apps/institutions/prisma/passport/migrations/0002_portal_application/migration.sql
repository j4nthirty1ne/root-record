
-- AlterTable
ALTER TABLE "passport_application" ADD COLUMN     "consent_request_id" TEXT,
ADD COLUMN     "error_code" TEXT,
ADD COLUMN     "error_message" TEXT,
ADD COLUMN     "expires_at" DATE,
ADD COLUMN     "issued_at" TIMESTAMP(3),
ADD COLUMN     "nid_number" TEXT,
ADD COLUMN     "office_id" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'OFFICE',
ADD COLUMN     "passport_number" TEXT,
ALTER COLUMN "prefilled" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "passport_application_consent_request_id_key" ON "passport_application"("consent_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "passport_application_passport_number_key" ON "passport_application"("passport_number");

