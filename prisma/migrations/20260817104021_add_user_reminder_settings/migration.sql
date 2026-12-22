-- AlterTable
ALTER TABLE "User" ADD COLUMN     "autoReminders" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "frequencyDays" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN     "notificationsEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "sendTime" TEXT NOT NULL DEFAULT '10:00';
