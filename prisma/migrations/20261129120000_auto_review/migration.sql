-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "reviewChecks" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "ProductVersion" ADD COLUMN     "manualVerifiedAt" TIMESTAMP(3),
ADD COLUMN     "manualVerifiedById" TEXT;

