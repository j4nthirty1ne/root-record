-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "moeys";

-- CreateTable
CREATE TABLE "school" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_kh" TEXT NOT NULL,
    "commune_code" TEXT NOT NULL,
    "level" TEXT NOT NULL,

    CONSTRAINT "school_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "root_record_id" TEXT NOT NULL,
    "name_kh" TEXT NOT NULL,
    "name_latin" TEXT NOT NULL,
    "date_of_birth" DATE NOT NULL,
    "sex" TEXT NOT NULL,
    "parents" JSONB,
    "grade" INTEGER,
    "class_name" TEXT,
    "consent_id" TEXT,
    "enrolled_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "student_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_change_log" (
    "id" TEXT NOT NULL,
    "student_id" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "old_value" JSONB,
    "new_value" JSONB,
    "correction_type" TEXT NOT NULL,
    "source_event_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_change_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_request" (
    "id" TEXT NOT NULL,
    "root_record_id" TEXT NOT NULL,
    "consent_request_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "preview" JSONB,
    "fields_received" TEXT[],
    "error_code" TEXT,
    "error_message" TEXT,
    "consent_id" TEXT,
    "school_id" TEXT NOT NULL,
    "student_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "access_request_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "student_root_record_id_idx" ON "student"("root_record_id");

-- CreateIndex
CREATE UNIQUE INDEX "student_school_id_root_record_id_key" ON "student"("school_id", "root_record_id");

-- CreateIndex
CREATE UNIQUE INDEX "student_change_log_student_id_source_event_id_field_key" ON "student_change_log"("student_id", "source_event_id", "field");

-- CreateIndex
CREATE UNIQUE INDEX "access_request_consent_request_id_key" ON "access_request"("consent_request_id");

-- AddForeignKey
ALTER TABLE "student" ADD CONSTRAINT "student_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "school"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_change_log" ADD CONSTRAINT "student_change_log_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student"("id") ON DELETE CASCADE ON UPDATE CASCADE;
