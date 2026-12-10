-- A birth with no hospital notice (born at home, or never registered) is declared at the commune counter with
-- evidence: witnesses, a village chief statement and, when very late, a court decision number. The evidence and the
-- declaration date stay on the registration; the record itself is unchanged.

-- AlterTable
ALTER TABLE "registration" ADD COLUMN     "birth_setting" TEXT,
ADD COLUMN     "declaration" JSONB,
ADD COLUMN     "declared_at" DATE;
