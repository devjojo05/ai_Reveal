-- CreateEnum
CREATE TYPE "ProgramTrack" AS ENUM ('CREATOR', 'AMBASSADOR');

-- CreateEnum
CREATE TYPE "ProgramStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN');

-- CreateTable
CREATE TABLE "ProgramApplication" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "track" "ProgramTrack" NOT NULL,
    "status" "ProgramStatus" NOT NULL DEFAULT 'PENDING',
    "links" TEXT[],
    "audience" INTEGER,
    "languages" TEXT[],
    "message" TEXT NOT NULL,
    "reviewNote" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "benefitsUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProgramApplication_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProgramApplication_track_status_createdAt_idx" ON "ProgramApplication"("track", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProgramApplication_userId_track_key" ON "ProgramApplication"("userId", "track");

-- AddForeignKey
ALTER TABLE "ProgramApplication" ADD CONSTRAINT "ProgramApplication_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

