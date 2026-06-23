-- AlterTable
ALTER TABLE "Reminder" ADD COLUMN     "attemptCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "jobId" TEXT,
ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "whatsappMessageId" TEXT;

-- CreateIndex
CREATE INDEX "Reminder_jobId_idx" ON "Reminder"("jobId");
