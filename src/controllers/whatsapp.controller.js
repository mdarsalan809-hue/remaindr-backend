const whatsappQueue = require('../queues/whatsapp.queue');
const { processIncomingWebhook } = require('../services/whatsapp.service');

const sendWhatsAppController = async (req, res, next) => {
  try {
    const { to, message, delay = 0 } = req.body;

    if (!to || !message) {
      const err = new Error('`to` and `message` are required');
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

    const cleanedTo = String(to).trim();
    const cleanedMessage = String(message).trim();

    const job = await whatsappQueue.add(
      'send-whatsapp-message',
      {
        to: cleanedTo,
        message: cleanedMessage,
      },
      {
        delay: normalizedDelay,
      }
    );

    return res.status(202).json({
      success: true,
      message: 'WhatsApp message queued successfully',
      data: {
        jobId: job.id,
        to: cleanedTo,
        queued: true,
        delay: normalizedDelay,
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