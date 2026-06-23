require('dotenv').config();
const { Worker } = require('bullmq');
const redisConnection = require('../config/redis');
const { sendWhatsAppMessage } = require('../services/whatsapp.service');

const worker = new Worker(
  'whatsapp-messages',
  async (job) => {
    const { to, message } = job.data;

    if (!to || !message) {
      throw new Error('Missing "to" or "message" in job data');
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