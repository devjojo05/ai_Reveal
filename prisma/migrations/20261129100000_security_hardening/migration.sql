ALTER TABLE "CliDeviceRequest" ADD COLUMN     "requestIp" TEXT;

ALTER TABLE "Session" ADD COLUMN     "elevatedUntil" TIMESTAMP(3);
