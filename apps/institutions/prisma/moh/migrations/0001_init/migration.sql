-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "moh";

-- CreateTable
CREATE TABLE "hospital" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_kh" TEXT NOT NULL,
    "place_code" TEXT NOT NULL,

    CONSTRAINT "hospital_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "birth_notification" (
    "id" TEXT NOT NULL,
    "hospital_id" TEXT NOT NULL,
    "mother_nid" TEXT NOT NULL,
    "father_nid" TEXT,
    "child_sex" TEXT NOT NULL,
    "birth_at" TIMESTAMP(3) NOT NULL,
    "place_code" TEXT NOT NULL,
    "birth_weight_grams" INTEGER NOT NULL,
    "proposed_name_kh" TEXT NOT NULL,
    "proposed_name_latin" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "moi_registration_id" TEXT,
    "root_record_id" TEXT,
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "birth_notification_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "birth_notification" ADD CONSTRAINT "birth_notification_hospital_id_fkey" FOREIGN KEY ("hospital_id") REFERENCES "hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
