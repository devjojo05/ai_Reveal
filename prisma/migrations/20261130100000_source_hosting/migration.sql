-- AlterEnum
ALTER TYPE "FileHosting" ADD VALUE 'SOURCE';

-- AlterTable
ALTER TABLE "PackageFile" ADD COLUMN     "source" JSONB;

