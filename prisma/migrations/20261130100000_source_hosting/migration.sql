ALTER TYPE "FileHosting" ADD VALUE 'SOURCE';

ALTER TABLE "PackageFile" ADD COLUMN     "source" JSONB;
