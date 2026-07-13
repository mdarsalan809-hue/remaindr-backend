require('dotenv').config();
const { Worker } = require('bullmq');
const redisConnection = require('../config/redis');
const { sendWhatsAppMessage } = require('../services/whatsapp.service');
const prisma = require('../services/prisma.service');

const worker = new Worker(
  'whatsapp-messages',
  async (job) => {
    const {
      reminderId,
      to,
      message,
      templateName,
      languageCode,
      templateParams = [],
    } = job.data;

    if (!to) {
      throw new Error('Missing "to" in job data');
    }

    let result;

    if (templateName) {
      if (!languageCode) {
        throw new Error('Missing "languageCode" for template message');
      }

      result = await sendWhatsAppMessage({
        to,
        templateName,
        languageCode,
        templateParams,
      });
    } else {
      if (!message) {
        throw new Error('Missing "message" in job data for text message');
      }

      result = await sendWhatsAppMessage({ to, message });
    }

    if (reminderId) {
      await prisma.reminder.update({
        where: { id: reminderId },
        data: {
          sentAt: new Date(),
          whatsappMessageId: result?.messages?.[0]?.id ?? null,
          lastError: null,
        },
      });
    }

    return result;
  },
  {
    connection: redisConnection,
    concurrency: 5,
  }
);

worker.on('completed', (job) => {
  console.log(`✅ WhatsApp job completed: ${job.id} | to: ${job.data?.to}`);
});

worker.on('failed', async (job, err) => {
  console.error(`❌ WhatsApp job failed: ${job?.id} | to: ${job?.data?.to} | ${err.message}`);

  const reminderId = job?.data?.reminderId;
  if (!reminderId) return;

  try {
    await prisma.reminder.update({
      where: { id: reminderId },
      data: {
        attemptCount: { increment: 1 },
        lastError: err.message,
      },
    });
  } catch (dbErr) {
    console.error(`Failed to update reminder ${reminderId}: ${dbErr.message}`);
  }
});

module.exports = worker;