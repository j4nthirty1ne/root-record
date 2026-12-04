-- KIDC (prototype, NSPI 2017-2026): random 10-digit IDs replace the per-commune sequence.
-- DropTable
DROP TABLE "commune_sequence";

-- CreateTable
CREATE TABLE "issued_kidc" (
    "kidc" TEXT NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "issued_kidc_pkey" PRIMARY KEY ("kidc")
);
