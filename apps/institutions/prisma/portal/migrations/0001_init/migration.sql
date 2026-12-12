-- The citizen portal: sessions opened from CamDigiKey identity assertions, consent requests and portal-signed
-- consents, and birth registrations waiting for a parent's confirmation (moved here from CamDigiKey).
-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "portal";

-- CreateTable
CREATE TABLE "user" (
    "id" TEXT NOT NULL,
    "nid" TEXT,
    "root_record_id" TEXT,
    "name_kh" TEXT NOT NULL,
    "name_latin" TEXT NOT NULL,
    "date_of_birth" DATE NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_sign_in_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session" (
    "token" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "assertion_jti" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_pkey" PRIMARY KEY ("token")
);

-- CreateTable
CREATE TABLE "consent_request" (
    "id" TEXT NOT NULL,
    "requester_member" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "fields" TEXT[],
    "subject_root_record_id" TEXT NOT NULL,
    "subject_name_kh" TEXT,
    "subject_name_latin" TEXT,
    "subject_date_of_birth" TEXT,
    "approver_rule" TEXT,
    "guardian_nids" TEXT[],
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "approver_user_id" TEXT,
    "approver_role" TEXT,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consent_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consent" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "token" TEXT,
    "collected_at" TIMESTAMP(3),
    "issued_at" TIMESTAMP(3) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "consent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pending_confirmation" (
    "registration_id" TEXT NOT NULL,
    "parent_nids" TEXT[],
    "confirmer_role" TEXT NOT NULL DEFAULT 'PARENT',
    "child_name_kh" TEXT NOT NULL,
    "child_name_latin" TEXT NOT NULL,
    "child_sex" TEXT NOT NULL,
    "child_dob" TEXT NOT NULL,
    "place_of_birth" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "root_record_id" TEXT,
    "confirmed_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pending_confirmation_pkey" PRIMARY KEY ("registration_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_nid_key" ON "user"("nid");

-- CreateIndex
CREATE UNIQUE INDEX "user_root_record_id_key" ON "user"("root_record_id");

-- CreateIndex
CREATE UNIQUE INDEX "session_assertion_jti_key" ON "session"("assertion_jti");

-- CreateIndex
CREATE INDEX "consent_request_subject_root_record_id_idx" ON "consent_request"("subject_root_record_id");

-- CreateIndex
CREATE UNIQUE INDEX "consent_request_id_key" ON "consent"("request_id");

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consent_request" ADD CONSTRAINT "consent_request_approver_user_id_fkey" FOREIGN KEY ("approver_user_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consent" ADD CONSTRAINT "consent_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "consent_request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

