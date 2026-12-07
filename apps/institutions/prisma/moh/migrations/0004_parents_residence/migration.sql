-- MoI handbook: the child's place of birth is the parents' permanent residence, not the hospital. The notice now
-- carries the parents' residence (it decides the receiving commune); the hospital's village is the place of delivery.
-- Prototype data is re-seeded (pnpm db:reset), so notifications are emptied first.
TRUNCATE "birth_notification";

-- AlterTable
ALTER TABLE "birth_notification" RENAME COLUMN "place_code" TO "place_of_delivery_code";

-- AlterTable
ALTER TABLE "birth_notification" ADD COLUMN     "parents_residence_commune_code" TEXT NOT NULL,
ADD COLUMN     "parents_residence_district_code" TEXT NOT NULL,
ADD COLUMN     "parents_residence_province_code" TEXT NOT NULL,
ADD COLUMN     "parents_residence_village_code" TEXT NOT NULL;
