-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "moi";

-- CreateTable
CREATE TABLE "admin_area" (
    "code" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "name_kh" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "parent_code" TEXT,

    CONSTRAINT "admin_area_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "hospital_location" (
    "hospital_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "commune_code" TEXT NOT NULL,

    CONSTRAINT "hospital_location_pkey" PRIMARY KEY ("hospital_id")
);

-- CreateTable
CREATE TABLE "national_id_citizen" (
    "nid" TEXT NOT NULL,
    "name_kh" TEXT NOT NULL,
    "name_latin" TEXT NOT NULL,
    "date_of_birth" DATE NOT NULL,
    "sex" TEXT NOT NULL,
    "commune_code" TEXT NOT NULL,

    CONSTRAINT "national_id_citizen_pkey" PRIMARY KEY ("nid")
);

-- CreateTable
CREATE TABLE "registration" (
    "id" TEXT NOT NULL,
    "notification_ref" TEXT,
    "hospital_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "name_kh" TEXT NOT NULL,
    "name_latin" TEXT NOT NULL,
    "sex" TEXT NOT NULL,
    "date_of_birth" DATE NOT NULL,
    "birth_at" TIMESTAMP(3),
    "lunar_date_of_birth" TEXT NOT NULL,
    "province_code" TEXT NOT NULL,
    "district_code" TEXT NOT NULL,
    "commune_code" TEXT NOT NULL,
    "place_of_birth_code" TEXT NOT NULL,
    "mother_nid" TEXT NOT NULL,
    "father_nid" TEXT,
    "notified_sex" TEXT,
    "notified_birth_at" TIMESTAMP(3),
    "notified_place_code" TEXT,
    "issues" JSONB NOT NULL DEFAULT '[]',
    "root_record_id" TEXT,
    "confirmed_by_nid" TEXT,
    "confirmed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "registration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "root_record" (
    "root_record_id" TEXT NOT NULL,
    "registration_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "duplicate_of" TEXT,
    "name_kh" TEXT NOT NULL,
    "name_latin" TEXT NOT NULL,
    "sex" TEXT NOT NULL,
    "date_of_birth" DATE NOT NULL,
    "lunar_date_of_birth" TEXT NOT NULL,
    "province_code" TEXT NOT NULL,
    "district_code" TEXT NOT NULL,
    "commune_code" TEXT NOT NULL,
    "place_of_birth_code" TEXT NOT NULL,
    "hospital_id" TEXT,
    "mother_nid" TEXT NOT NULL,
    "father_nid" TEXT,
    "nationality" TEXT NOT NULL DEFAULT 'KHM',
    "version" INTEGER NOT NULL DEFAULT 1,
    "qr_token_id" TEXT NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "root_record_pkey" PRIMARY KEY ("root_record_id")
);

-- CreateTable
CREATE TABLE "record_revision" (
    "id" TEXT NOT NULL,
    "root_record_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "correction_type" TEXT NOT NULL,
    "changed_fields" TEXT[],
    "before" JSONB NOT NULL,
    "after" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "requested_by" TEXT NOT NULL,
    "event_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "record_revision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commune_sequence" (
    "commune_code" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "next" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "commune_sequence_pkey" PRIMARY KEY ("commune_code","year")
);

-- CreateIndex
CREATE UNIQUE INDEX "registration_notification_ref_key" ON "registration"("notification_ref");

-- CreateIndex
CREATE UNIQUE INDEX "registration_root_record_id_key" ON "registration"("root_record_id");

-- CreateIndex
CREATE INDEX "registration_mother_nid_date_of_birth_idx" ON "registration"("mother_nid", "date_of_birth");

-- CreateIndex
CREATE UNIQUE INDEX "root_record_registration_id_key" ON "root_record"("registration_id");

-- CreateIndex
CREATE UNIQUE INDEX "root_record_qr_token_id_key" ON "root_record"("qr_token_id");

-- CreateIndex
CREATE INDEX "root_record_mother_nid_date_of_birth_idx" ON "root_record"("mother_nid", "date_of_birth");

-- CreateIndex
CREATE UNIQUE INDEX "record_revision_root_record_id_version_key" ON "record_revision"("root_record_id", "version");

-- AddForeignKey
ALTER TABLE "record_revision" ADD CONSTRAINT "record_revision_root_record_id_fkey" FOREIGN KEY ("root_record_id") REFERENCES "root_record"("root_record_id") ON DELETE RESTRICT ON UPDATE CASCADE;
