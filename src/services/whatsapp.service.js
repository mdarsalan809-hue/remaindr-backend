const prisma = require('./prisma.service');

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
  processIncomingWebhook,
};