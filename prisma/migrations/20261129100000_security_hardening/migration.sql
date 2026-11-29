-- AlterTable
ALTER TABLE "CliDeviceRequest" ADD COLUMN     "requestIp" TEXT;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "elevatedUntil" TIMESTAMP(3);

