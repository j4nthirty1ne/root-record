-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "gateway";

-- CreateTable
CREATE TABLE "member" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "api_key_hash" TEXT NOT NULL,

    CONSTRAINT "member_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "subsystem" (
    "id" SERIAL NOT NULL,
    "member_code" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "base_url" TEXT NOT NULL,

    CONSTRAINT "subsystem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service" (
    "id" SERIAL NOT NULL,
    "subsystem_id" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "upstream_path" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "returns_personal_data" BOOLEAN NOT NULL,
    "filter_response" BOOLEAN NOT NULL,
    "subject_in_path" BOOLEAN NOT NULL,

    CONSTRAINT "service_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "acl_rule" (
    "id" SERIAL NOT NULL,
    "client_member" TEXT NOT NULL,
    "client_subsystem" TEXT NOT NULL,
    "service_id" INTEGER NOT NULL,
    "allowed_fields" TEXT[],
    "min_subject_age" INTEGER,

    CONSTRAINT "acl_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "client" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "subject_root_record_id" TEXT,
    "fields_returned" TEXT[],
    "consent_id" TEXT,
    "purpose" TEXT,
    "status" TEXT NOT NULL,
    "http_status" INTEGER NOT NULL,
    "detail" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'REQUEST',
    "provider_member" TEXT,
    "fields_requested" TEXT[],
    "fields_stripped" TEXT[],
    "response_timestamp" TEXT,
    "response_signature" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription" (
    "id" SERIAL NOT NULL,
    "event_type" TEXT NOT NULL,
    "member_code" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,

    CONSTRAINT "subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_event" (
    "id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "publisher" TEXT NOT NULL,
    "subject_root_record_id" TEXT,
    "payload" JSONB NOT NULL,
    "fanned_out" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery" (
    "id" TEXT NOT NULL,
    "outbox_event_id" TEXT NOT NULL,
    "subscription_id" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fields_delivered" TEXT[],
    "last_error" TEXT,
    "delivered_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subject_holder" (
    "member_code" TEXT NOT NULL,
    "subject_root_record_id" TEXT NOT NULL,
    "fields_held" TEXT[],
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subject_holder_pkey" PRIMARY KEY ("member_code","subject_root_record_id")
);

-- CreateTable
CREATE TABLE "exchange_feed" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "client_member" TEXT NOT NULL,
    "provider_member" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "subject_masked" TEXT,
    "fields_returned" TEXT[],
    "fields_stripped" TEXT[],
    "consent_id_short" TEXT,
    "purpose" TEXT,
    "status" TEXT NOT NULL,
    "detail" TEXT,
    "http_status" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exchange_feed_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subsystem_member_code_code_key" ON "subsystem"("member_code", "code");

-- CreateIndex
CREATE UNIQUE INDEX "service_subsystem_id_code_method_key" ON "service"("subsystem_id", "code", "method");

-- CreateIndex
CREATE UNIQUE INDEX "acl_rule_client_member_client_subsystem_service_id_key" ON "acl_rule"("client_member", "client_subsystem", "service_id");

-- CreateIndex
CREATE INDEX "audit_log_subject_root_record_id_created_at_idx" ON "audit_log"("subject_root_record_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_log_request_id_idx" ON "audit_log"("request_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_event_type_member_code_key" ON "subscription"("event_type", "member_code");

-- CreateIndex
CREATE INDEX "outbox_event_fanned_out_idx" ON "outbox_event"("fanned_out");

-- CreateIndex
CREATE INDEX "delivery_status_next_attempt_at_idx" ON "delivery"("status", "next_attempt_at");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_outbox_event_id_subscription_id_key" ON "delivery"("outbox_event_id", "subscription_id");

-- CreateIndex
CREATE INDEX "exchange_feed_created_at_idx" ON "exchange_feed"("created_at");

-- AddForeignKey
ALTER TABLE "subsystem" ADD CONSTRAINT "subsystem_member_code_fkey" FOREIGN KEY ("member_code") REFERENCES "member"("code") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service" ADD CONSTRAINT "service_subsystem_id_fkey" FOREIGN KEY ("subsystem_id") REFERENCES "subsystem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "acl_rule" ADD CONSTRAINT "acl_rule_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery" ADD CONSTRAINT "delivery_outbox_event_id_fkey" FOREIGN KEY ("outbox_event_id") REFERENCES "outbox_event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery" ADD CONSTRAINT "delivery_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;
