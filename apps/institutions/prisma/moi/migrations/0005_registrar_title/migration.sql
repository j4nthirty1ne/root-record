-- Certificate signer: the title (មេឃុំ / ចៅសង្កាត់) follows the type of the issuing commune; "ស្តីទី" when acting.
-- AlterTable
ALTER TABLE "admin_area" ADD COLUMN     "registrar_acting" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "root_record" ADD COLUMN     "registrar_acting" BOOLEAN NOT NULL DEFAULT false;

-- Place of birth = the parents' residence at birth (MoI handbook), so MOI no longer checks it against the
-- hospital: the hospital location stays with MoH (birth notification only).
-- DropTable
DROP TABLE "hospital_location";
