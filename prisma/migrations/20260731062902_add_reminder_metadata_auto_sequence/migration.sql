-- AlterEnum
ALTER TYPE "ReminderSource" ADD VALUE 'AUTO_SEQUENCE';

-- AlterTable
ALTER TABLE "Reminder" ADD COLUMN     "metadata" JSONB;
