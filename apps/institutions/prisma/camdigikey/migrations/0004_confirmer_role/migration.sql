-- A birth registration is confirmed by a parent, or, for a person aged 15+ with an ID card, by that person.

-- AlterTable
ALTER TABLE "pending_confirmation" ADD COLUMN     "confirmer_role" TEXT NOT NULL DEFAULT 'PARENT';
