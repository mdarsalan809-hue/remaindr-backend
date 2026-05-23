/*
  Warnings:

  - The `type` column on the `Reminder` table would be dropped and recreated. This will lead to data loss if there is data in the column.
*/

-- CreateEnum
CREATE TYPE "ReminderType" AS ENUM ('PROMISE', 'FOLLOW_UP', 'AUTO_REMINDER');

-- CreateEnum
CREATE TYPE "ReminderStatus" AS ENUM ('PENDING', 'COMPLETED', 'MISSED', 'RESCHEDULED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReminderSource" AS ENUM ('BUYER_PROMISE', 'SELLER_MANUAL', 'SYSTEM_AUTO');

-- DropForeignKey
ALTER TABLE "Customer" DROP CONSTRAINT "Customer_userId_fkey";

-- DropForeignKey
ALTER TABLE "Reminder" DROP CONSTRAINT "Reminder_customerId_fkey";

-- AlterTable
ALTER TABLE "Customer"
ADD COLUMN "lastPromiseDate" TIMESTAMP(3),
ADD COLUMN "nextFollowUpAt" TIMESTAMP(3),
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Reminder"
ADD COLUMN "completedAt" TIMESTAMP(3),
ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "followUpDate" TIMESTAMP(3),
ADD COLUMN "note" TEXT,
ADD COLUMN "promiseDate" TIMESTAMP(3),
ADD COLUMN "promisedAmount" INTEGER,
ADD COLUMN "source" "ReminderSource" NOT NULL DEFAULT 'SELLER_MANUAL',
ADD COLUMN "status" "ReminderStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
DROP COLUMN "type",
ADD COLUMN "type" "ReminderType" NOT NULL DEFAULT 'PROMISE',
ALTER COLUMN "sentAt" DROP NOT NULL,
ALTER COLUMN "sentAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "User"
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Cleanup defaults
ALTER TABLE "Customer" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "Reminder" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "User" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- CreateIndex
CREATE INDEX "Customer_userId_idx" ON "Customer"("userId");

-- CreateIndex
CREATE INDEX "Customer_userId_nextFollowUpAt_idx" ON "Customer"("userId", "nextFollowUpAt");

-- CreateIndex
CREATE INDEX "Customer_userId_lastPromiseDate_idx" ON "Customer"("userId", "lastPromiseDate");

-- CreateIndex
CREATE INDEX "Reminder_customerId_idx" ON "Reminder"("customerId");

-- CreateIndex
CREATE INDEX "Reminder_customerId_status_idx" ON "Reminder"("customerId", "status");

-- CreateIndex
CREATE INDEX "Reminder_customerId_followUpDate_idx" ON "Reminder"("customerId", "followUpDate");

-- CreateIndex
CREATE INDEX "Reminder_status_followUpDate_idx" ON "Reminder"("status", "followUpDate");

-- CreateIndex
CREATE INDEX "Reminder_type_status_idx" ON "Reminder"("type", "status");

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reminder" ADD CONSTRAINT "Reminder_customerId_fkey"
FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;