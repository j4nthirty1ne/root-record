-- Official administrative areas (Ministry of Planning 2023): villages are coded, places point to a village.
-- Prototype data is re-seeded (pnpm db:reset), so the reshaped tables are emptied first. issued_kidc is kept.
TRUNCATE "record_revision", "root_record", "registration", "national_id_citizen", "hospital_location", "register_book", "admin_area";

-- AlterTable
ALTER TABLE "admin_area" RENAME COLUMN "level" TO "type";

-- CreateIndex
CREATE INDEX "admin_area_parent_code_idx" ON "admin_area"("parent_code");

-- AlterTable
ALTER TABLE "hospital_location" RENAME COLUMN "commune_code" TO "village_code";

-- AlterTable
ALTER TABLE "national_id_citizen" DROP COLUMN "residence_village",
ADD COLUMN     "pob_village_code" TEXT,
ADD COLUMN     "residence_village_code" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "registration" DROP COLUMN "pob_village",
DROP COLUMN "residence_village",
ADD COLUMN     "residence_village_code" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "root_record" DROP COLUMN "pob_village",
DROP COLUMN "residence_village",
ADD COLUMN     "residence_village_code" TEXT NOT NULL;
