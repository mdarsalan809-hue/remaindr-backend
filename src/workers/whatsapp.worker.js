require('dotenv').config();
const { Worker } = require('bullmq');
const redisConnection = require('../config/redis');
const { sendWhatsAppMessage } = require('../services/whatsapp.service');

const worker = new Worker(
  'whatsapp-messages',
  async (job) => {
    const {
      to,
      message,
      templateName,
      languageCode,
      templateParams = [],
    } = job.data;

    if (!to) {
      throw new Error('Missing "to" in job data');
    }

    if (templateName) {
      if (!languageCode) {
        throw new Error('Missing "languageCode" for template message');
      }

      const result = await sendWhatsAppMessage({
        to,
        templateName,
        languageCode,
        templateParams,
      });

      return result;
    }

    if (!message) {
      throw new Error('Missing "message" in job data for text message');
    }

    const result = await sendWhatsAppMessage({ to, message });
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

worker.on('failed', (job, err) => {
  console.error(`❌ WhatsApp job failed: ${job?.id} | to: ${job?.data?.to} | ${err.message}`);
});

module.exports = worker;