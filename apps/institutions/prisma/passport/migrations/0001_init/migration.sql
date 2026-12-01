-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "passport";

-- CreateTable
CREATE TABLE "passport_application" (
    "id" TEXT NOT NULL,
    "root_record_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "prefilled" JSONB NOT NULL,
    "change_log" JSONB NOT NULL DEFAULT '[]',
    "consent_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "passport_application_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "passport_application_root_record_id_idx" ON "passport_application"("root_record_id");
