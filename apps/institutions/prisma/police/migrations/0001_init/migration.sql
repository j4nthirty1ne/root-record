-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "police";

-- CreateTable
CREATE TABLE "household" (
    "id" TEXT NOT NULL,
    "commune_code" TEXT NOT NULL,
    "village_code" TEXT NOT NULL,
    "house_no" TEXT NOT NULL,
    "street" TEXT,
    "address_kh" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "household_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "family_book" (
    "id" TEXT NOT NULL,
    "book_no" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "issued_at" DATE NOT NULL,
    "issued_by" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "family_book_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "family_book_member" (
    "id" SERIAL NOT NULL,
    "family_book_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "relationship" TEXT NOT NULL,
    "nid" TEXT,
    "kidc" TEXT,
    "last_name_kh" TEXT NOT NULL,
    "first_name_kh" TEXT NOT NULL,
    "last_name_en" TEXT NOT NULL,
    "first_name_en" TEXT NOT NULL,
    "gender" TEXT NOT NULL,
    "dob" DATE NOT NULL,
    "source" TEXT NOT NULL,
    "evidence" JSONB,
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "family_book_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "residence_book" (
    "id" TEXT NOT NULL,
    "book_no" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "issued_at" DATE NOT NULL,
    "issued_by" TEXT NOT NULL,

    CONSTRAINT "residence_book_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "residence_book_member" (
    "id" SERIAL NOT NULL,
    "residence_book_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "relationship" TEXT NOT NULL,
    "nid" TEXT,
    "kidc" TEXT,
    "last_name_kh" TEXT NOT NULL,
    "first_name_kh" TEXT NOT NULL,
    "gender" TEXT NOT NULL,
    "dob" DATE NOT NULL,
    "moved_in_at" DATE NOT NULL,

    CONSTRAINT "residence_book_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pending_task" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title_kh" TEXT NOT NULL,
    "kidc" TEXT NOT NULL,
    "request" JSONB NOT NULL,
    "parent_nids" TEXT[],
    "evidence" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "done_at" TIMESTAMP(3),

    CONSTRAINT "pending_task_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "household_commune_code_idx" ON "household"("commune_code");

-- CreateIndex
CREATE UNIQUE INDEX "family_book_book_no_key" ON "family_book"("book_no");

-- CreateIndex
CREATE INDEX "family_book_member_nid_idx" ON "family_book_member"("nid");

-- CreateIndex
CREATE UNIQUE INDEX "family_book_member_family_book_id_seq_key" ON "family_book_member"("family_book_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "family_book_member_family_book_id_kidc_key" ON "family_book_member"("family_book_id", "kidc");

-- CreateIndex
CREATE UNIQUE INDEX "residence_book_book_no_key" ON "residence_book"("book_no");

-- CreateIndex
CREATE INDEX "residence_book_member_nid_idx" ON "residence_book_member"("nid");

-- CreateIndex
CREATE UNIQUE INDEX "residence_book_member_residence_book_id_seq_key" ON "residence_book_member"("residence_book_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "pending_task_type_kidc_key" ON "pending_task"("type", "kidc");

-- AddForeignKey
ALTER TABLE "family_book" ADD CONSTRAINT "family_book_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "household"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "family_book_member" ADD CONSTRAINT "family_book_member_family_book_id_fkey" FOREIGN KEY ("family_book_id") REFERENCES "family_book"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "residence_book" ADD CONSTRAINT "residence_book_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "household"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "residence_book_member" ADD CONSTRAINT "residence_book_member_residence_book_id_fkey" FOREIGN KEY ("residence_book_id") REFERENCES "residence_book"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

