-- Request a birth certificate online: the hospital keeps its notice at MoH; a parent asks in the citizen portal
-- (through CamDigiKey), and only then does MoI pull the notice and create the commune's draft. The parent may fix the
-- child's names while it is a draft.

-- AlterTable
ALTER TABLE "registration" ADD COLUMN     "parent_edited_at" TIMESTAMP(3),
ADD COLUMN     "request_channel" TEXT,
ADD COLUMN     "requested_at" TIMESTAMP(3),
ADD COLUMN     "requested_by_nid" TEXT;

-- CreateIndex
CREATE INDEX "registration_requested_by_nid_idx" ON "registration"("requested_by_nid");
