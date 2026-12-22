require('dotenv').config();
const { Worker, UnrecoverableError } = require('bullmq');
const redisConnection = require('../config/redis');
const { sendWhatsAppMessage } = require('../services/whatsapp.service');
const prisma = require('../services/prisma.service');
const { scheduleReminderJob } = require('../services/reminder.scheduler');
const { normalizeIndianPhone } = require('../utils/phone.util');

const TEMPLATE_NAME =
  process.env.WHATSAPP_REMINDER_TEMPLATE_NAME || 'payment_reminder';

const TEMPLATE_LANGUAGE =
  process.env.WHATSAPP_REMINDER_TEMPLATE_LANG || 'en';

const isPermanentWhatsAppError = (err) => {
  const code = String(err?.code ?? '');
  const message = String(err?.message ?? '');

  const permanentCodes = [
    '131030',
    '132000',
    '132001',
  ];

  const permanentMessages = [
    'Recipient phone number not in allowed list',
    'Number of parameters does not match the expected number of params',
    'Template name does not exist in the translation',
    'Authentication Error',
  ];

  return (
    permanentCodes.includes(code) ||
    permanentMessages.some((text) => message.includes(text))
  );
};

async function createNextDayReminder(currentJobData) {
  const {
    customerId,
    followUpDate,
    metadata,
    reminderId,
  } = currentJobData;

  const currentDay = metadata?.day ?? 0;
  const nextDay = currentDay + 1;

  if (nextDay > 3) {
    console.log(
      `🛑 Stopping sequence at Day ${currentDay} for customer ${customerId}`
    );
    return;
  }

  const nextDate = new Date(followUpDate);
  nextDate.setDate(nextDate.getDate() + 1);

  console.log('📌 Creating next reminder with data:', {
    customerId,
    type: 'FOLLOW_UP',
    source: 'SYSTEM_AUTO',
    followUpDate: nextDate.toISOString(),
    metadata: {
      day: nextDay,
      sequenceId: metadata?.sequenceId || reminderId,
    },
  });

  const nextReminder = await prisma.reminder.create({
    data: {
      customerId,
      type: 'FOLLOW_UP',
      source: 'SYSTEM_AUTO',
      status: 'PENDING',
      followUpDate: nextDate,
      note: `Day ${nextDay} auto follow-up`,
      metadata: {
        day: nextDay,
        sequenceId: metadata?.sequenceId || reminderId,
      },
    },
  });

  console.log(`📅 Created Day ${nextDay} reminder: ${nextReminder.id}`);

  const customer = await prisma.customer.findUnique({
    where: {
      id: customerId,
    },
    select: {
      id: true,
      name: true,
      phone: true,
      amount: true,
    },
  });

  if (!customer) {
    throw new Error(`Customer not found: ${customerId}`);
  }

  await scheduleReminderJob({
    reminder: nextReminder,
    customer,
  });

  console.log(`📬 Day ${nextDay} reminder queued`);

  return nextReminder;
}

async function buildTemplateParams(reminderId) {
  const reminder = await prisma.reminder.findUnique({
    where: {
      id: reminderId,
    },
    include: {
      customer: true,
    },
  });

  if (!reminder) {
    throw new UnrecoverableError(
      `Reminder not found: ${reminderId}`
    );
  }

  const customerName =
    reminder.customer?.name ||
    reminder.customer?.fullName ||
    'Customer';

  const amount =
    reminder.promisedAmount != null
      ? reminder.promisedAmount
      : reminder.customer?.amount ?? 0;

  return [customerName, String(amount)];
}

const worker = new Worker(
  'whatsapp-messages',
  async (job) => {
    console.log(
      '🧾 Job data:',
      JSON.stringify(job.data, null, 2)
    );

    const {
      reminderId,
      to,
      templateName: jobTemplateName,
      languageCode: jobLanguageCode,
      templateParams: jobTemplateParams = [],
      metadata = {},
      type,
      customerId,
      followUpDate,
    } = job.data;

    const normalizedTo = normalizeIndianPhone(to);

    console.log('📞 Normalized phone:', normalizedTo);

    /*
     * Prevent sending a reminder that has already been
     * successfully accepted by WhatsApp.
     */
    if (reminderId) {
      const reminder = await prisma.reminder.findUnique({
        where: {
          id: reminderId,
        },
        select: {
          status: true,
        },
      });

      if (!reminder) {
        throw new UnrecoverableError(
          `Reminder not found: ${reminderId}`
        );
      }

      if (
        reminder.status === 'COMPLETED' ||
        reminder.status === 'CANCELLED'
      ) {
        console.log(
          `⏭️ Reminder ${reminder.status.toLowerCase()}, skipping WhatsApp: ${reminderId}`
        );

        return {
          skipped: true,
          reason:
            reminder.status === 'COMPLETED'
              ? 'already_completed'
              : 'reminder_cancelled',
        };
      }
    }

    console.log('🏷️ Metadata:', metadata);
    console.log('📆 followUpDate:', followUpDate);
    console.log('🧩 type:', type);
    console.log('👤 customerId:', customerId);

    if (!normalizedTo) {
      throw new UnrecoverableError(
        `Invalid WhatsApp number: ${to}`
      );
    }

    const templateName =
      jobTemplateName || TEMPLATE_NAME;

    const languageCode =
      jobLanguageCode || TEMPLATE_LANGUAGE;

    let templateParams = jobTemplateParams;

    if (!templateParams || templateParams.length === 0) {
      if (!reminderId) {
        throw new UnrecoverableError(
          'Missing "reminderId" to build template params'
        );
      }

      templateParams =
        await buildTemplateParams(reminderId);
    }

    console.log('🧾 Template payload:', {
      templateName,
      languageCode,
      templateParams,
    });

    let result;

    try {
      result = await sendWhatsAppMessage({
        to: normalizedTo,
        templateName,
        languageCode,
        templateParams,
      });
    } catch (err) {
      if (isPermanentWhatsAppError(err)) {
        console.error(
          `🛑 Permanent WhatsApp error for reminder ${reminderId}: ${err.message}`
        );

        throw new UnrecoverableError(err.message);
      }

      throw err;
    }

    console.log(
      '✅ WhatsApp send result:',
      result
    );

    if (reminderId) {
      try {
        /*
         * WhatsApp was successfully accepted by Meta.
         *
         * Mark the reminder as completed so the cron
         * safety-net does not try to send it again.
         */
        await prisma.reminder.update({
          where: {
            id: reminderId,
          },
          data: {
            sentAt: new Date(),
            status: 'COMPLETED',
            completedAt: new Date(),
            whatsappMessageId:
              result?.messages?.[0]?.id ?? null,
            lastError: null,
          },
        });

        console.log(
          `📝 Reminder marked COMPLETED and sent: ${reminderId}`
        );

        /*
         * FOLLOW_UP reminders have their own sequence.
         * Keep Day 1 → Day 2 → Day 3 behaviour.
         */
        if (type === 'FOLLOW_UP') {
          console.log(
            '➡️ Creating next day reminder for:',
            {
              customerId,
              followUpDate,
              metadata,
              reminderId,
            }
          );

          await createNextDayReminder({
            customerId,
            followUpDate,
            metadata,
            reminderId,
          });
        }
      } catch (dbErr) {
        /*
         * WhatsApp was already sent successfully.
         *
         * Do not throw here, otherwise BullMQ may retry
         * and potentially send the same WhatsApp again.
         */
        console.error(
          `WhatsApp sent but failed to update reminder ${reminderId}: ${dbErr.message}`
        );
      }
    }

    return result;
  },
  {
    connection: redisConnection,
    concurrency: 5,
  }
);

worker.on('completed', (job) => {
  console.log(
    `✅ WhatsApp job completed: ${job.id} | to: ${
      job.data?.to
    } | day: ${
      job.data?.metadata?.day ?? 0
    }`
  );
});

worker.on('failed', async (job, err) => {
  const reminderId = job?.data?.reminderId;

  console.error(
    `❌ WhatsApp job failed: ${job?.id} | to: ${
      job?.data?.to
    } | ${err.message}`
  );

  if (!reminderId) {
    return;
  }

  const attemptsMade =
    job.attemptsMade ?? 0;

  const maxAttempts =
    job.opts?.attempts ?? 1;

  const errorDetails = {
    message: err.message,
    code: err.code ?? null,
    subcode: err.subcode ?? null,
    type: err.type ?? null,
    attemptsMade,
    maxAttempts,
  };

  const lastError =
    JSON.stringify(errorDetails);

  try {
    /*
     * The reminder may have been deleted or otherwise removed
     * while the BullMQ job was still in Redis.
     *
     * In that case there is nothing left to update. The job
     * failure is already logged above, so exit cleanly.
     */
    const reminder = await prisma.reminder.findUnique({
      where: {
        id: reminderId,
      },
      select: {
        id: true,
      },
    });

    if (!reminder) {
      console.warn(
        `⚠️ Reminder no longer exists, skipping failure update: ${reminderId}`
      );

      return;
    }

    await prisma.reminder.update({
      where: {
        id: reminderId,
      },
      data: {
        attemptCount: attemptsMade,
        lastError,
      },
    });

    console.log(
      `📝 Reminder failure recorded: ${reminderId} | attempt ${attemptsMade}/${maxAttempts}`
    );
  } catch (dbErr) {
    console.error(
      `Failed to record WhatsApp failure for reminder ${reminderId}: ${dbErr.message}`
    );
  }
});

worker.on('error', (err) => {
  console.error(
    '❌ WhatsApp worker error:',
    err
  );
});

module.exports = worker;