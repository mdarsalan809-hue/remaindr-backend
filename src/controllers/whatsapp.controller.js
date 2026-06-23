const whatsappQueue = require('../queues/whatsapp.queue');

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

    const job = await whatsappQueue.add(
      'send-whatsapp-message',
      {
        to: String(to).trim(),
        message: String(message).trim(),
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
        to: String(to).trim(),
        queued: true,
        delay: normalizedDelay,
      },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  sendWhatsAppController,
};