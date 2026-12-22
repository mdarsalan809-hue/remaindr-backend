-- CreateEnum
CREATE TYPE "WhatsAppStatus" AS ENUM ('SENT', 'DELIVERED', 'READ', 'FAILED');

-- AlterTable
ALTER TABLE "Reminder" ADD COLUMN     "whatsappStatus" "WhatsAppStatus";
