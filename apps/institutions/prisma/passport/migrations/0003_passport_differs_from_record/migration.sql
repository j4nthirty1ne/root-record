
-- AlterTable
ALTER TABLE "passport_application" ADD COLUMN     "outdated_at" TIMESTAMP(3),
ADD COLUMN     "outdated_fields" TEXT[] DEFAULT ARRAY[]::TEXT[];

