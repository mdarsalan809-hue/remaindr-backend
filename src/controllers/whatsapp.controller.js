const whatsappQueue = require('../queues/whatsapp.queue');
const { processIncomingWebhook } = require('../services/whatsapp.service');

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

const sendWhatsAppController = async (req, res, next) => {
  try {
    const {
      to,
      message,
      delay = 0,
      templateName,
      languageCode,
      templateParams = [],
    } = req.body;

    if (!to) {
      const err = new Error('`to` is required');
      err.statusCode = 400;
      err.code = 'VALIDATION_ERROR';
      throw err;
    }

    const normalizedDelay = Number(delay) || 0;

    if (normalizedDelay < 0) {
      const err = new Error('`delay` must be 0 or greater');
      err.statusCode = 400;
      err.code = 'VALIDATION_ERROR';
      throw err;
    }

    const cleanedTo = normalizeIndianPhone(to);

    if (!cleanedTo) {
      const err = new Error('Invalid Indian WhatsApp number');
      err.statusCode = 400;
      err.code = 'VALIDATION_ERROR';
      throw err;
    }

    let jobData = {
      to: cleanedTo,
    };

    if (templateName) {
      if (!languageCode) {
        const err = new Error('`languageCode` is required for template messages');
        err.statusCode = 400;
        err.code = 'VALIDATION_ERROR';
        throw err;
      }

      jobData = {
        ...jobData,
        templateName: String(templateName).trim(),
        languageCode: String(languageCode).trim(),
        templateParams: Array.isArray(templateParams) ? templateParams : [],
      };
    } else {
      if (!message) {
        const err = new Error('`message` is required for text messages');
        err.statusCode = 400;
        err.code = 'VALIDATION_ERROR';
        throw err;
      }

      jobData = {
        ...jobData,
        message: String(message).trim(),
      };
    }

    const job = await whatsappQueue.add('send-whatsapp-message', jobData, {
      delay: normalizedDelay,
    });

    return res.status(202).json({
      success: true,
      message: 'WhatsApp message queued successfully',
      data: {
        jobId: job.id,
        to: cleanedTo,
        queued: true,
        delay: normalizedDelay,
        type: templateName ? 'template' : 'text',
      },
    });
  } catch (error) {
    next(error);
  }
};

const verifyWebhookController = (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;

  if (mode === 'subscribe' && token === verifyToken) {
    console.log('[WEBHOOK] Verified successfully');
    return res.status(200).send(challenge);
  }

  console.warn('[WEBHOOK] Verification failed');
  return res.sendStatus(403);
};

const receiveWebhookController = async (req, res) => {
  res.sendStatus(200);

  try {
    await processIncomingWebhook(req.body);
  } catch (err) {
    console.error('[WEBHOOK] Processing error:', err.message);
  }
};

module.exports = {
  sendWhatsAppController,
  verifyWebhookController,
  receiveWebhookController,
};