const axios = require('axios');
const prisma = require('./prisma.service');

function normalizeIndianPhone(phone) {
  if (!phone) return null;

  const raw = String(phone).trim();
  let cleaned = raw.replace(/[^\d+]/g, '');

  if (cleaned.startsWith('+')) {
    cleaned = '+' + cleaned.slice(1).replace(/\D/g, '');
  } else {
    cleaned = cleaned.replace(/\D/g, '');
  }

  if (/^\+91\d{10}$/.test(cleaned)) return cleaned;
  if (/^91\d{10}$/.test(cleaned)) return `+${cleaned}`;
  if (/^\d{10}$/.test(cleaned)) return `+91${cleaned}`;

  return null;
}

function getPhoneVariants(phone) {
  const normalized = normalizeIndianPhone(phone);

  if (!normalized) return [];

  const digitsOnly = normalized.replace('+', '');
  const local = digitsOnly.slice(-10);

  return [...new Set([normalized, digitsOnly, local])];
}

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

  const normalizedTo = normalizeIndianPhone(to);

  if (!normalizedTo) {
    throw new Error(`Invalid WhatsApp number: ${to}`);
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
    to: normalizedTo.replace('+', ''),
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
      text: {
        body: message,
      },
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
    const metaError = err.response?.data?.error;

    if (metaError) {
      const error = new Error(
        metaError.message || 'WhatsApp API request failed'
      );

      error.code = metaError.code;
      error.subcode = metaError.error_subcode;
      error.type = metaError.type;

      throw error;
    }

    throw err;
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
      const normalizedFromPhone = normalizeIndianPhone(fromPhone);
      const phoneVariants = getPhoneVariants(fromPhone);
      const text = msg.text?.body || '';

      if (!normalizedFromPhone) {
        console.warn(
          `[WEBHOOK] Invalid incoming phone: ${fromPhone}`
        );
        continue;
      }

      const customer = await prisma.customer.findFirst({
        where: {
          phone: {
            in: phoneVariants,
          },
        },
      });

      if (customer) {
        console.log(
          `[WEBHOOK] Customer reply received | customerId: ${customer.id} | from: ${normalizedFromPhone}`
        );

        if (text) {
          console.log(
            `[WEBHOOK] Reply recorded for customer ${customer.id}`
          );
        }
      } else {
        console.warn(
          `[WEBHOOK] No customer matched for incoming phone: ${normalizedFromPhone}`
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

      const whatsappStatusMap = {
        sent: 'SENT',
        delivered: 'DELIVERED',
        read: 'READ',
        failed: 'FAILED',
      };

      const whatsappStatus = whatsappStatusMap[status.status];

      if (!whatsappStatus) {
        console.warn(
          `[WEBHOOK] Unsupported WhatsApp status: ${status.status}`
        );
        continue;
      }

      try {
        const reminder = await prisma.reminder.findFirst({
          where: {
            whatsappMessageId: status.id,
          },
          select: {
            id: true,
          },
        });

        if (!reminder) {
          console.warn(
            `[WEBHOOK] No reminder found for WhatsApp message: ${status.id}`
          );
          continue;
        }

        const failedError = status.errors?.[0];

        const lastError =
          whatsappStatus === 'FAILED'
            ? failedError
              ? JSON.stringify({
                  code: failedError.code ?? null,
                  title: failedError.title ?? null,
                  message: failedError.message ?? null,
                  details:
                    failedError.error_data?.details ?? null,
                })
              : 'WhatsApp message failed'
            : null;

        await prisma.reminder.update({
          where: {
            id: reminder.id,
          },
          data: {
            whatsappStatus,
            ...(whatsappStatus === 'FAILED'
              ? { lastError }
              : {}),
          },
        });

        console.log(
          `[WEBHOOK] Reminder ${reminder.id} WhatsApp status updated: ${whatsappStatus}`
        );
      } catch (dbErr) {
        console.error(
          `[WEBHOOK] Failed to update WhatsApp status for ${status.id}: ${dbErr.message}`
        );
      }
    }
  }
};

module.exports = {
  sendWhatsAppMessage,
  processIncomingWebhook,
};