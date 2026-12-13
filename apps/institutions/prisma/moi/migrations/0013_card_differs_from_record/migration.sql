
-- AlterTable
ALTER TABLE "national_id_citizen" ADD COLUMN     "outdated_at" TIMESTAMP(3),
ADD COLUMN     "outdated_fields" TEXT[] DEFAULT ARRAY[]::TEXT[];

