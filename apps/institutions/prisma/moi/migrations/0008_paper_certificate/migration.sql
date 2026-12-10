-- A clerk can digitise an existing paper birth certificate. The registration remembers where it came from, and a
-- paper draft carries the certificate's original register entry, which the record keeps (no new entry is issued).

-- AlterTable
ALTER TABLE "registration" ADD COLUMN     "paper_certificate_no" TEXT,
ADD COLUMN     "paper_register_book_no" TEXT,
ADD COLUMN     "paper_registered_at" DATE,
ADD COLUMN     "paper_registrar_name" TEXT,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'HOSPITAL_NOTICE';
