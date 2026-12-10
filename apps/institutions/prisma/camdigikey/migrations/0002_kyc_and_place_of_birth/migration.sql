-- CamDigiKey KYC identities; pending confirmations show the place of birth instead of the hospital name.

-- AlterTable
ALTER TABLE "pending_confirmation" DROP COLUMN "hospital_name",
ADD COLUMN     "place_of_birth" TEXT;

-- CreateTable
CREATE TABLE "kyc_identity" (
    "id_number" TEXT NOT NULL,
    "last_name_kh" TEXT NOT NULL,
    "first_name_kh" TEXT NOT NULL,
    "last_name_en" TEXT NOT NULL,
    "first_name_en" TEXT NOT NULL,
    "gender" TEXT NOT NULL,
    "dob" TEXT NOT NULL,
    "issued_date" TEXT NOT NULL,
    "expired_date" TEXT NOT NULL,

    CONSTRAINT "kyc_identity_pkey" PRIMARY KEY ("id_number")
);

