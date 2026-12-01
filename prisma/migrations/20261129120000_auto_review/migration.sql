ALTER TABLE "Product" ADD COLUMN     "reviewChecks" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "ProductVersion" ADD COLUMN     "manualVerifiedAt" TIMESTAMP(3),
ADD COLUMN     "manualVerifiedById" TEXT;
