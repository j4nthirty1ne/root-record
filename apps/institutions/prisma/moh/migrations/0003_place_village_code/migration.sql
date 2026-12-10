-- The place of birth is now a village code from the Ministry of Planning 2023 list (re-seeded data).
TRUNCATE "birth_notification", "hospital";

-- AlterTable
ALTER TABLE "hospital" DROP COLUMN "village";
