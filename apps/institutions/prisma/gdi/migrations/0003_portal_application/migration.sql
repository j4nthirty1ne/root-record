
-- AlterTable
ALTER TABLE "id_application" ADD COLUMN     "office_id" TEXT,
ADD COLUMN     "residence_village_code" TEXT;

-- AlterTable
ALTER TABLE "access_request" ADD COLUMN     "office_id" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'OFFICE',
ADD COLUMN     "residence_village_code" TEXT;

