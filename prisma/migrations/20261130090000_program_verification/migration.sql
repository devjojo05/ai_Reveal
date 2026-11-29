-- AlterTable
ALTER TABLE "ProgramApplication" ADD COLUMN     "addedByAdmin" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "contact" TEXT,
ADD COLUMN     "proofCheckedAt" TIMESTAMP(3),
ADD COLUMN     "proofCode" TEXT,
ADD COLUMN     "proofUrl" TEXT;

