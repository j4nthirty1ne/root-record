-- CreateTable
CREATE TABLE "correction_request" (
    "id" TEXT NOT NULL,
    "root_record_id" TEXT NOT NULL,
    "correction_type" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "requester_nid" TEXT NOT NULL,
    "requester_role" TEXT NOT NULL,
    "base_version" INTEGER NOT NULL,
    "changed_fields" TEXT[],
    "before" JSONB NOT NULL,
    "after" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "clerk_note" TEXT,
    "decided_by" TEXT,
    "decided_at" TIMESTAMP(3),
    "applied_version" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "correction_request_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "correction_request_root_record_id_idx" ON "correction_request"("root_record_id");

-- CreateIndex
CREATE INDEX "correction_request_status_idx" ON "correction_request"("status");

-- AddForeignKey
ALTER TABLE "correction_request" ADD CONSTRAINT "correction_request_root_record_id_fkey" FOREIGN KEY ("root_record_id") REFERENCES "root_record"("root_record_id") ON DELETE RESTRICT ON UPDATE CASCADE;

