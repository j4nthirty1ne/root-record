-- Tamper-evident audit log for the CamDX lane: every audit entry is chained to the previous one
-- (hash = sha256(prev_hash + entry), in seq order). Entries written before this migration have no hash;
-- the chain starts at the first hashed entry.
-- Also: the gateway signature on forwarded/delivered messages, and the field names a client sent
-- (names only — values are never logged).

-- AlterTable
ALTER TABLE "audit_log" ADD COLUMN     "fields_sent" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "hash" TEXT,
ADD COLUMN     "prev_hash" TEXT,
ADD COLUMN     "request_signature" TEXT,
ADD COLUMN     "seq" SERIAL NOT NULL;

-- AlterTable
ALTER TABLE "exchange_feed" ADD COLUMN     "fields_sent" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "signed" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "audit_log_seq_key" ON "audit_log"("seq");
