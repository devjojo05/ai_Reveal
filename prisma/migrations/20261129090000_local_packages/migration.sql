-- CreateEnum
CREATE TYPE "ProductDelivery" AS ENUM ('REMOTE', 'LOCAL');

-- CreateEnum
CREATE TYPE "PackageRuntime" AS ENUM ('LLAMA_CPP', 'WEB');

-- CreateEnum
CREATE TYPE "PackageStatus" AS ENUM ('UPLOADING', 'CHECKING', 'CHECK_FAILED', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'REVOKED');

-- CreateEnum
CREATE TYPE "FileHosting" AS ENUM ('PLATFORM', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "PackageFileRole" AS ENUM ('MODEL', 'CODE', 'ASSET');

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "delivery" "ProductDelivery" NOT NULL DEFAULT 'REMOTE';

-- CreateTable
CREATE TABLE "ModelPackage" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "runtime" "PackageRuntime" NOT NULL,
    "config" JSONB NOT NULL DEFAULT '{}',
    "status" "PackageStatus" NOT NULL DEFAULT 'UPLOADING',
    "checks" JSONB NOT NULL DEFAULT '[]',
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "contentKeyEncrypted" TEXT NOT NULL,
    "checkStartedAt" TIMESTAMP(3),
    "signedManifest" TEXT,
    "signature" TEXT,
    "reviewNote" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModelPackage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PackageFile" (
    "id" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "role" "PackageFileRole" NOT NULL,
    "size" BIGINT NOT NULL,
    "encryptedSize" BIGINT NOT NULL,
    "chunkSize" INTEGER NOT NULL,
    "sha256Plain" TEXT NOT NULL,
    "sha256Encrypted" TEXT NOT NULL,
    "hosting" "FileHosting" NOT NULL,
    "url" TEXT,
    "storageKey" TEXT,
    "uploadedBytes" BIGINT NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PackageFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Device" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "Device_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KeyGrant" (
    "id" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "entitlementId" TEXT NOT NULL,
    "validUntil" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KeyGrant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ModelPackage_versionId_key" ON "ModelPackage"("versionId");

-- CreateIndex
CREATE INDEX "ModelPackage_status_idx" ON "ModelPackage"("status");

-- CreateIndex
CREATE INDEX "ModelPackage_productId_idx" ON "ModelPackage"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "PackageFile_storageKey_key" ON "PackageFile"("storageKey");

-- CreateIndex
CREATE UNIQUE INDEX "PackageFile_packageId_path_key" ON "PackageFile"("packageId", "path");

-- CreateIndex
CREATE INDEX "Device_userId_idx" ON "Device"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Device_userId_publicKey_key" ON "Device"("userId", "publicKey");

-- CreateIndex
CREATE INDEX "KeyGrant_deviceId_idx" ON "KeyGrant"("deviceId");

-- CreateIndex
CREATE INDEX "KeyGrant_packageId_idx" ON "KeyGrant"("packageId");

-- CreateIndex
CREATE INDEX "KeyGrant_entitlementId_idx" ON "KeyGrant"("entitlementId");

-- AddForeignKey
ALTER TABLE "ModelPackage" ADD CONSTRAINT "ModelPackage_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelPackage" ADD CONSTRAINT "ModelPackage_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "ProductVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PackageFile" ADD CONSTRAINT "PackageFile_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "ModelPackage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Device" ADD CONSTRAINT "Device_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KeyGrant" ADD CONSTRAINT "KeyGrant_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "ModelPackage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KeyGrant" ADD CONSTRAINT "KeyGrant_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KeyGrant" ADD CONSTRAINT "KeyGrant_entitlementId_fkey" FOREIGN KEY ("entitlementId") REFERENCES "Entitlement"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Cohérence des tailles (jamais négatives ; l envoi ne dépasse jamais la taille déclarée).
ALTER TABLE "PackageFile" ADD CONSTRAINT "PackageFile_sizes_check" CHECK ("size" >= 0 AND "encryptedSize" >= 0 AND "uploadedBytes" >= 0 AND "uploadedBytes" <= "encryptedSize" AND "chunkSize" > 0);
