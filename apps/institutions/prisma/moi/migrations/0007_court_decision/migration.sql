-- A change only a court may order (e.g. a new name) is applied by the commune with the court decision number,
-- which is kept with the revision. Without the number the same change is refused (COURT_ORDER_REQUIRED).

-- AlterTable
ALTER TABLE "record_revision" ADD COLUMN     "court_decision_no" TEXT;
