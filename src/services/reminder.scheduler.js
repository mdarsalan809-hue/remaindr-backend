const prisma = require('./prisma.service');
const whatsappQueue = require('../queues/whatsapp.queue');
const { normalizeIndianPhone } = require('../utils/phone.util');

const DEFAULT_TEMPLATE_NAME =
  process.env.WHATSAPP_REMINDER_TEMPLATE_NAME || 'payment_reminder';

const DEFAULT_LANGUAGE_CODE =
  process.env.WHATSAPP_REMINDER_TEMPLATE_LANG || 'en';

const buildReminderJobId = (reminderId) => `reminder-${reminderId}`;

const scheduleReminderJob = async ({ reminder, customer }) => {
  if (!customer?.phone) {
    throw new Error('Customer phone is required for reminder scheduling');
  }

  const normalizedPhone = normalizeIndianPhone(customer.phone);

  if (!normalizedPhone) {
    throw new Error('Invalid customer phone number');
  }

  const delay = Math.max(
    0,
    new Date(reminder.followUpDate).getTime() - Date.now()
  );

  const templateParams = [
    customer.name || 'Customer',
    String(reminder.promisedAmount ?? customer.amount ?? ''),
  ];

  const job = await whatsappQueue.add(
    'send-whatsapp-message',
    {
      to: normalizedPhone,
      reminderId: reminder.id,
      customerId: reminder.customerId,
      type: reminder.type,
      followUpDate: reminder.followUpDate.toISOString(),
      promiseDate: reminder.promiseDate
        ? reminder.promiseDate.toISOString()
        : null,
      promisedAmount: reminder.promisedAmount ?? null,
      metadata: reminder.metadata || {},
      templateName: DEFAULT_TEMPLATE_NAME,
      languageCode: DEFAULT_LANGUAGE_CODE,
      templateParams,
    },
    {
      delay,
      jobId: buildReminderJobId(reminder.id),
    }
  );

  await prisma.reminder.update({
    where: { id: reminder.id },
    data: {
      jobId: String(job.id),
      lastError: null,
    },
  });

  return job;
};

module.exports = {
  scheduleReminderJob,
};