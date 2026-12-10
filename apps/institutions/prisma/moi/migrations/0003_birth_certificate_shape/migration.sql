-- Birth record shape of the Cambodian certificate (child / father / mother / residence / registration).
-- Prototype data is re-seeded (pnpm db:reset), so the reshaped tables are emptied first. issued_kidc is kept.
TRUNCATE "record_revision", "root_record", "registration", "national_id_citizen", "hospital_location";

-- DropIndex
DROP INDEX "registration_mother_nid_date_of_birth_idx";

-- DropIndex
DROP INDEX "root_record_mother_nid_date_of_birth_idx";

-- AlterTable
ALTER TABLE "admin_area" ADD COLUMN     "registrar_name" TEXT;

-- AlterTable
ALTER TABLE "hospital_location" DROP COLUMN "name";

-- AlterTable
ALTER TABLE "national_id_citizen" DROP COLUMN "date_of_birth",
DROP COLUMN "name_kh",
DROP COLUMN "name_latin",
DROP COLUMN "sex",
ADD COLUMN     "dob" DATE NOT NULL,
ADD COLUMN     "first_name_en" TEXT NOT NULL,
ADD COLUMN     "first_name_kh" TEXT NOT NULL,
ADD COLUMN     "gender" TEXT NOT NULL,
ADD COLUMN     "last_name_en" TEXT NOT NULL,
ADD COLUMN     "last_name_kh" TEXT NOT NULL,
ADD COLUMN     "nationality" TEXT NOT NULL DEFAULT 'KHM',
ADD COLUMN     "pob_commune" TEXT NOT NULL,
ADD COLUMN     "pob_country" TEXT NOT NULL,
ADD COLUMN     "pob_district" TEXT NOT NULL,
ADD COLUMN     "pob_province" TEXT NOT NULL,
ADD COLUMN     "pob_village" TEXT NOT NULL,
ADD COLUMN     "residence_village" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "registration" DROP COLUMN "date_of_birth",
DROP COLUMN "father_nid",
DROP COLUMN "lunar_date_of_birth",
DROP COLUMN "mother_nid",
DROP COLUMN "name_kh",
DROP COLUMN "name_latin",
DROP COLUMN "notified_sex",
DROP COLUMN "sex",
ADD COLUMN     "dob" DATE NOT NULL,
ADD COLUMN     "father" JSONB,
ADD COLUMN     "father_id_number" TEXT,
ADD COLUMN     "first_name_en" TEXT NOT NULL,
ADD COLUMN     "first_name_kh" TEXT NOT NULL,
ADD COLUMN     "gender" TEXT NOT NULL,
ADD COLUMN     "last_name_en" TEXT NOT NULL,
ADD COLUMN     "last_name_kh" TEXT NOT NULL,
ADD COLUMN     "lunar_dob" TEXT,
ADD COLUMN     "mother" JSONB NOT NULL,
ADD COLUMN     "mother_id_number" TEXT,
ADD COLUMN     "nationality" TEXT NOT NULL DEFAULT 'KHM',
ADD COLUMN     "notified_gender" TEXT,
ADD COLUMN     "pob_village" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "residence_village" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "root_record" DROP COLUMN "date_of_birth",
DROP COLUMN "father_nid",
DROP COLUMN "hospital_id",
DROP COLUMN "issued_at",
DROP COLUMN "lunar_date_of_birth",
DROP COLUMN "mother_nid",
DROP COLUMN "name_kh",
DROP COLUMN "name_latin",
DROP COLUMN "sex",
ADD COLUMN     "certificate_no" TEXT NOT NULL,
ADD COLUMN     "dob" DATE NOT NULL,
ADD COLUMN     "father" JSONB,
ADD COLUMN     "father_id_number" TEXT,
ADD COLUMN     "first_name_en" TEXT NOT NULL,
ADD COLUMN     "first_name_kh" TEXT NOT NULL,
ADD COLUMN     "gender" TEXT NOT NULL,
ADD COLUMN     "issued_at_place" TEXT NOT NULL,
ADD COLUMN     "last_name_en" TEXT NOT NULL,
ADD COLUMN     "last_name_kh" TEXT NOT NULL,
ADD COLUMN     "lunar_dob" TEXT,
ADD COLUMN     "mother" JSONB NOT NULL,
ADD COLUMN     "mother_id_number" TEXT,
ADD COLUMN     "pob_village" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "register_book_no" TEXT NOT NULL,
ADD COLUMN     "registered_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "registrar_name" TEXT NOT NULL,
ADD COLUMN     "residence_village" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "register_book" (
    "commune_code" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "book_no" TEXT NOT NULL,
    "next_certificate" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "register_book_pkey" PRIMARY KEY ("commune_code","year")
);

-- CreateIndex
CREATE INDEX "registration_mother_id_number_dob_idx" ON "registration"("mother_id_number", "dob");

-- CreateIndex
CREATE INDEX "root_record_mother_id_number_dob_idx" ON "root_record"("mother_id_number", "dob");

-- CreateIndex
CREATE UNIQUE INDEX "root_record_commune_code_register_book_no_certificate_no_key" ON "root_record"("commune_code", "register_book_no", "certificate_no");

