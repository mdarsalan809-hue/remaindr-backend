const axios = require('axios');
const prisma = require('./prisma.service');

const sendWhatsAppMessage = async ({
  to,
  message,
  templateName,
  languageCode,
  templateParams = [],
}) => {
  if (!to) {
    throw new Error('"to" is required');
  }

  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const apiVersion = process.env.WHATSAPP_API_VERSION || 'v21.0';

  if (!phoneNumberId || !accessToken) {
    throw new Error('Missing WhatsApp environment variables');
  }

  const url = `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`;

  let payload = {
    messaging_product: 'whatsapp',
    to,
  };

  if (templateName) {
    if (!languageCode) {
      throw new Error('languageCode is required for template messages');
    }

    payload = {
      ...payload,
      type: 'template',
      template: {
        name: templateName,
        language: {
          code: languageCode,
        },
        components: [
          {
            type: 'body',
            parameters: templateParams.map((value) => ({
              type: 'text',
              text: String(value),
            })),
          },
        ],
      },
    };
  } else {
    if (!message) {
      throw new Error('message is required for text messages');
    }

    payload = {
      ...payload,
      type: 'text',
      text: { body: message },
    };
  }

  try {
    const response = await axios.post(url, payload, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      timeout: 10000,
    });

    return response.data;
  } catch (err) {
    console.log('\n========== META ERROR ==========');
    console.log(JSON.stringify(err.response?.data, null, 2));
    console.log('================================\n');

    const metaError = err.response?.data?.error?.message;
    throw new Error(metaError || err.message);
  }
};

const processIncomingWebhook = async (body) => {
  const entry = body?.entry?.[0];
  const change = entry?.changes?.[0];
  const value = change?.value;

  if (!value) return;

  const messages = value.messages;
  if (messages && messages.length > 0) {
    for (const msg of messages) {
      const fromPhone = msg.from;
      const text = msg.text?.body || '';

      console.log(`[WEBHOOK] Reply from ${fromPhone}: ${text}`);

      const customer = await prisma.customer.findFirst({
        where: { phone: fromPhone },
      });

      if (customer) {
        await prisma.reminder.updateMany({
          where: {
            customerId: customer.id,
            status: 'PENDING',
          },
          data: {
            status: 'COMPLETED',
            completedAt: new Date(),
          },
        });

        console.log(
          `[WEBHOOK] Stopped follow-ups for customer ${customer.id} (replied)`
        );
      }
    }
  }

  const statuses = value.statuses;
  if (statuses && statuses.length > 0) {
    for (const status of statuses) {
      console.log(
        `[WEBHOOK] Message ${status.id} status: ${status.status}`
      );
    }
  }
};

module.exports = {
  sendWhatsAppMessage,
  processIncomingWebhook,
};