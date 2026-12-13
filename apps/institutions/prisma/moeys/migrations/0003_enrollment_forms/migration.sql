
-- CreateTable
CREATE TABLE "enrollment_form" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "school_year" TEXT NOT NULL,
    "grades" INTEGER[],
    "fields" TEXT[],
    "extra_fields" TEXT[],
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enrollment_form_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enrollment_application" (
    "id" TEXT NOT NULL,
    "form_id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "root_record_id" TEXT NOT NULL,
    "grade" INTEGER NOT NULL,
    "contact_phone" TEXT,
    "access_request_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "class_name" TEXT,
    "refused_reason" TEXT,
    "student_id" TEXT,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "enrollment_application_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "enrollment_application_access_request_id_key" ON "enrollment_application"("access_request_id");

-- CreateIndex
CREATE INDEX "enrollment_application_root_record_id_idx" ON "enrollment_application"("root_record_id");

-- CreateIndex
CREATE INDEX "enrollment_application_school_id_status_idx" ON "enrollment_application"("school_id", "status");

-- AddForeignKey
ALTER TABLE "enrollment_form" ADD CONSTRAINT "enrollment_form_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "school"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollment_application" ADD CONSTRAINT "enrollment_application_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "enrollment_form"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

