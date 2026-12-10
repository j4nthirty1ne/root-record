-- Proposed child names in four parts; gender; hospital village. Prototype data is re-seeded.
TRUNCATE "birth_notification";

-- AlterTable
ALTER TABLE "hospital" ADD COLUMN     "village" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "birth_notification" DROP COLUMN "child_sex",
DROP COLUMN "proposed_name_kh",
DROP COLUMN "proposed_name_latin",
ADD COLUMN     "child_gender" TEXT NOT NULL,
ADD COLUMN     "proposed_first_name_en" TEXT NOT NULL,
ADD COLUMN     "proposed_first_name_kh" TEXT NOT NULL,
ADD COLUMN     "proposed_last_name_en" TEXT NOT NULL,
ADD COLUMN     "proposed_last_name_kh" TEXT NOT NULL;

