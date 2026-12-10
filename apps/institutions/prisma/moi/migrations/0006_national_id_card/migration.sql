-- The national ID register holds the card itself: validity, height and visible marks (ភិនភាគ), and, for first
-- cards issued by GDI from a root record, the holder's KIDC. Prototype data is re-seeded (pnpm db:reset), so the
-- register is emptied before the required card dates are added.
TRUNCATE "national_id_citizen";

-- AlterTable
ALTER TABLE "national_id_citizen" ADD COLUMN     "distinguishing_marks" TEXT,
ADD COLUMN     "expired_date" DATE NOT NULL,
ADD COLUMN     "height_cm" INTEGER,
ADD COLUMN     "issued_date" DATE NOT NULL,
ADD COLUMN     "root_record_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "national_id_citizen_root_record_id_key" ON "national_id_citizen"("root_record_id");
