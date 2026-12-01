-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "gdi";

-- CreateTable
CREATE TABLE "id_application" (
    "id" TEXT NOT NULL,
    "root_record_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "prefilled" JSONB NOT NULL,
    "change_log" JSONB NOT NULL DEFAULT '[]',
    "consent_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "id_application_pkey" PRIMARY KEY ("id")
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
    "application_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "access_request_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "id_application_root_record_id_idx" ON "id_application"("root_record_id");

-- CreateIndex
CREATE UNIQUE INDEX "access_request_consent_request_id_key" ON "access_request"("consent_request_id");
