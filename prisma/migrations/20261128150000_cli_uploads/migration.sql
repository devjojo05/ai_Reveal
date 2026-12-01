CREATE TYPE "DeviceRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'DENIED', 'CONSUMED');

ALTER TABLE "ApiKey" ADD COLUMN     "scopes" TEXT[] DEFAULT ARRAY['run']::TEXT[];

CREATE TABLE "CliDeviceRequest" (
    "id" TEXT NOT NULL,
    "deviceCodeHash" TEXT NOT NULL,
    "userCode" TEXT NOT NULL,
    "clientName" TEXT NOT NULL,
    "status" "DeviceRequestStatus" NOT NULL DEFAULT 'PENDING',
    "userId" TEXT,
    "apiKeyId" TEXT,
    "keyEncrypted" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CliDeviceRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Upload" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Upload_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CliDeviceRequest_deviceCodeHash_key" ON "CliDeviceRequest"("deviceCodeHash");

CREATE UNIQUE INDEX "CliDeviceRequest_userCode_key" ON "CliDeviceRequest"("userCode");

CREATE INDEX "CliDeviceRequest_status_expiresAt_idx" ON "CliDeviceRequest"("status", "expiresAt");

CREATE UNIQUE INDEX "Upload_key_key" ON "Upload"("key");

CREATE INDEX "Upload_userId_createdAt_idx" ON "Upload"("userId", "createdAt");

CREATE INDEX "Upload_userId_sha256_idx" ON "Upload"("userId", "sha256");

ALTER TABLE "Upload" ADD CONSTRAINT "Upload_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
