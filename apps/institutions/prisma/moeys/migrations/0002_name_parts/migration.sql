-- Student records mirror the birth record field names. Prototype data is re-seeded.
TRUNCATE "student_change_log", "student";

-- AlterTable
ALTER TABLE "student" DROP COLUMN "date_of_birth",
DROP COLUMN "name_kh",
DROP COLUMN "name_latin",
DROP COLUMN "parents",
DROP COLUMN "sex",
ADD COLUMN     "dob" DATE NOT NULL,
ADD COLUMN     "father" JSONB,
ADD COLUMN     "first_name_en" TEXT NOT NULL,
ADD COLUMN     "first_name_kh" TEXT NOT NULL,
ADD COLUMN     "gender" TEXT NOT NULL,
ADD COLUMN     "last_name_en" TEXT NOT NULL,
ADD COLUMN     "last_name_kh" TEXT NOT NULL,
ADD COLUMN     "mother" JSONB;

