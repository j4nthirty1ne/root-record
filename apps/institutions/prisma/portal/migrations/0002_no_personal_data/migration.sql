-- The citizen portal stores no personal data. Consent requests and consents were copied to MoI by its migration
-- 0012_confirmed_flow (MoI is migrated first); births waiting for confirmation are read from MoI on each view. What
-- stays: the account link (CamDigiKey subject ↔ ID number), short-lived sessions, notifications with links, settings.

-- DropTable
DROP TABLE "pending_confirmation";
DROP TABLE "consent";
DROP TABLE "consent_request";
-- Sessions now carry a portal-signed token: everyone signs in again.
DROP TABLE "session";

-- CreateTable
CREATE TABLE "account_link" (
    "id" TEXT NOT NULL,
    "nid" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_sign_in_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_link_pkey" PRIMARY KEY ("id")
);
INSERT INTO "account_link" ("id", "nid", "created_at", "last_sign_in_at") SELECT "id", "nid", "created_at", "last_sign_in_at" FROM "user";
DROP TABLE "user";

-- CreateTable
CREATE TABLE "session" (
    "jti" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "assertion_jti" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_pkey" PRIMARY KEY ("jti")
);

-- CreateTable
CREATE TABLE "notification" (
    "id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "link" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMP(3),

    CONSTRAINT "notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_settings" (
    "account_id" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'km',

    CONSTRAINT "user_settings_pkey" PRIMARY KEY ("account_id")
);

-- CreateTable
CREATE TABLE "used_assertion" (
    "jti" TEXT NOT NULL,
    "used_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "used_assertion_pkey" PRIMARY KEY ("jti")
);

-- CreateIndex
CREATE UNIQUE INDEX "account_link_nid_key" ON "account_link"("nid");
CREATE UNIQUE INDEX "session_assertion_jti_key" ON "session"("assertion_jti");
CREATE INDEX "notification_account_id_idx" ON "notification"("account_id");

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "account_link"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification" ADD CONSTRAINT "notification_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "account_link"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "account_link"("id") ON DELETE CASCADE ON UPDATE CASCADE;
