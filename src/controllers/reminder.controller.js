const { z } = require('zod');
const prisma = require('../services/prisma.service');
const asyncHandler = require('../middleware/async.handler');
const whatsappQueue = require('../queues/whatsapp.queue');
const { normalizeIndianPhone } = require('../utils/phone.util');
const { scheduleReminderJob } = require('../services/reminder.scheduler');
const RESPONSE_CODES = Object.freeze({
  REMINDER_NOT_FOUND: 'REMINDER_NOT_FOUND',
  CUSTOMER_NOT_FOUND: 'CUSTOMER_NOT_FOUND',
  UNAUTHORIZED: 'UNAUTHORIZED',
  INVALID_DATE: 'INVALID_DATE',
  USER_NOT_FOUND: 'USER_NOT_FOUND',
});

const customerIdSchema = z.object({
  customerId: z.string().trim().min(1),
});

const reminderIdSchema = z.object({
  id: z.string().trim().min(1),
});

const isoDateString = (field) =>
  z.string().datetime({ message: `Invalid ${field}` });

const createReminderSchema = z
  .object({
    customerId: z.string().trim().min(1),
    type: z.enum(['PROMISE', 'FOLLOW_UP', 'AUTO_REMINDER']),
    source: z
      .enum(['BUYER_PROMISE', 'SELLER_MANUAL', 'SYSTEM_AUTO'])
      .default('SELLER_MANUAL'),
    followUpDate: isoDateString('followUpDate'),
    promiseDate: isoDateString('promiseDate').optional(),
    promisedAmount: z.number().int().positive().optional(),
    note: z.string().trim().max(500).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === 'PROMISE' && !data.promiseDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['promiseDate'],
        message: 'promiseDate is required when type is PROMISE',
      });
    }

    if (data.promisedAmount && !data.promiseDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['promisedAmount'],
        message: 'promisedAmount requires promiseDate',
      });
    }
  });

const updateReminderSchema = z
  .object({
    status: z
      .enum(['PENDING', 'COMPLETED', 'MISSED', 'RESCHEDULED', 'CANCELLED'])
      .optional(),
    followUpDate: isoDateString('followUpDate').optional(),
    note: z.string().trim().max(500).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required',
  });

const logger = {
  info: (payload) => console.log('[INFO]', payload),
};

const getAuthenticatedUserId = (req) => {
  const userId = req.user?.userId;
  if (!userId) {
    const err = new Error('Unauthorized');
    err.statusCode = 401;
    err.code = RESPONSE_CODES.UNAUTHORIZED;
    throw err;
  }
  return userId;
};

const parseDateOrThrow = (value, code, fieldName) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    const err = new Error(`Invalid ${fieldName}`);
    err.statusCode = 400;
    err.code = code;
    throw err;
  }
  return date;
};

// ─── Owned-resource helpers ─────────────────────────────────────

const assertOwnedCustomer = async (customerId, userId) => {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, userId },
    select: {
      id: true,
      name: true,
      phone: true,
      amount: true,
    },
  });

  if (!customer) {
    const err = new Error('Customer not found');
    err.statusCode = 404;
    err.code = RESPONSE_CODES.CUSTOMER_NOT_FOUND;
    throw err;
  }

  return customer;
};

// Fetches the authenticated user's default reminder settings —
// used to decide whether/when to auto-create a follow-up reminder.
const getUserReminderSettings = async (userId) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      autoReminders: true,
      notificationsEnabled: true,
      sendTime: true,
      frequencyDays: true,
    },
  });

  if (!user) {
    const err = new Error('User not found');
    err.statusCode = 404;
    err.code = RESPONSE_CODES.USER_NOT_FOUND;
    throw err;
  }

  return user;
};

const assertOwnedReminder = async (reminderId, userId) => {
  const reminder = await prisma.reminder.findFirst({
    where: {
      id: reminderId,
      customer: { userId },
    },
    select: {
      id: true,
      customerId: true,
      type: true,
      status: true,
      followUpDate: true,
      promiseDate: true,
      promisedAmount: true,
      note: true,
      source: true,
      sentAt: true,
      completedAt: true,
      createdAt: true,
      updatedAt: true,
      jobId: true,
    },
  });

  if (!reminder) {
    const err = new Error('Reminder not found');
    err.statusCode = 404;
    err.code = RESPONSE_CODES.REMINDER_NOT_FOUND;
    throw err;
  }

  return reminder;
};

const mapReminder = (r) => ({
  id: r.id,
  customerId: r.customerId,
  type: r.type,
  source: r.source,
  status: r.status,
  followUpDate: r.followUpDate,
  promiseDate: r.promiseDate ?? null,
  promisedAmount: r.promisedAmount ?? null,
  note: r.note ?? null,
  sentAt: r.sentAt ?? null,
  completedAt: r.completedAt ?? null,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  jobId: r.jobId ?? null,
});

const sendSuccess = (res, data, message = 'OK', status = 200) =>
  res.status(status).json({ success: true, message, data });

const recomputeCustomerReminderSummary = async (customerId) => {
  const [nextPendingReminder, latestPromiseReminder] = await prisma.$transaction(
    [
      prisma.reminder.findFirst({
        where: {
          customerId,
          status: 'PENDING',
        },
        orderBy: { followUpDate: 'asc' },
        select: { followUpDate: true },
      }),
      prisma.reminder.findFirst({
        where: {
          customerId,
          type: 'PROMISE',
          promiseDate: { not: null },
        },
        orderBy: { promiseDate: 'desc' },
        select: { promiseDate: true },
      }),
    ]
  );

  await prisma.customer.update({
    where: { id: customerId },
    data: {
      nextFollowUpAt: nextPendingReminder?.followUpDate ?? null,
      lastPromiseDate: latestPromiseReminder?.promiseDate ?? null,
    },
  });
};

const removeReminderJob = async (jobId) => {
  if (!jobId) return;

  try {
    const job = await whatsappQueue.getJob(jobId);
    if (job) {
      await job.remove();
    }
  } catch (error) {
    console.error(`[QUEUE] Failed to remove job ${jobId}: ${error.message}`);
  }
};
const cancelRelatedAutoReminders = async (sourceReminderId) => {
  const autoReminders = await prisma.reminder.findMany({
    where: {
      type: 'AUTO_REMINDER',
      status: 'PENDING',
    },
    select: {
      id: true,
      jobId: true,
      metadata: true,
    },
  });

  const relatedReminders = autoReminders.filter((reminder) => {
    const metadata = reminder.metadata;

    if (!metadata || typeof metadata !== 'object') {
      return false;
    }

    return metadata.sourceReminderId === sourceReminderId;
  });

  for (const reminder of relatedReminders) {
    await removeReminderJob(reminder.jobId);

    await prisma.reminder.update({
      where: {
        id: reminder.id,
      },
      data: {
        status: 'CANCELLED',
        jobId: null,
      },
    });

    logger.info({
      event: 'auto.reminder.cancelled',
      reminderId: reminder.id,
      sourceReminderId,
    });
  }
};

const getReminders = asyncHandler(async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  const { customerId } = customerIdSchema.parse(req.params);

  await assertOwnedCustomer(customerId, userId);

  const reminders = await prisma.reminder.findMany({
    where: { customerId },
    orderBy: [{ followUpDate: 'asc' }, { createdAt: 'desc' }],
  });

  return sendSuccess(res, { reminders: reminders.map(mapReminder) });
});

const getTodayReminders = asyncHandler(async (req, res) => {
  const userId = getAuthenticatedUserId(req);

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const endOfDay = new Date();
  endOfDay.setHours(23, 59, 59, 999);

  const reminders = await prisma.reminder.findMany({
    where: {
      status: 'PENDING',
      followUpDate: { gte: startOfDay, lte: endOfDay },
      customer: { userId },
    },
    include: {
      customer: {
        select: { id: true, name: true, phone: true, amount: true },
      },
    },
    orderBy: { followUpDate: 'asc' },
  });

  return sendSuccess(res, {
    reminders: reminders.map((r) => ({
      ...mapReminder(r),
      customer: r.customer,
    })),
  });
});

const createReminder = asyncHandler(async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  const data = createReminderSchema.parse(req.body);

  const customer = await assertOwnedCustomer(data.customerId, userId);

  // Fetch the business's default reminder settings — used below to
  // decide whether/when to auto-create a follow-up AUTO_REMINDER.
  const userSettings = await getUserReminderSettings(userId);

  const followUpDate = parseDateOrThrow(
    data.followUpDate,
    RESPONSE_CODES.INVALID_DATE,
    'followUpDate'
  );

  const promiseDate = data.promiseDate
    ? parseDateOrThrow(data.promiseDate, RESPONSE_CODES.INVALID_DATE, 'promiseDate')
    : null;

  const reminder = await prisma.reminder.create({
    data: {
      customerId: data.customerId,
      type: data.type,
      source: data.source,
      status: 'PENDING',
      followUpDate,
      promiseDate,
      promisedAmount: data.promisedAmount ?? null,
      note: data.note ?? null,
    },
  });

  await scheduleReminderJob({ reminder, customer });

  // Create the next automatic reminder using the business settings.
  // The PROMISE reminder above is never touched — this is a
  // separate, independent AUTO_REMINDER.
  if (data.type === 'PROMISE' && userSettings.autoReminders) {
    const frequencyDays = userSettings.frequencyDays;
    const sendTime = userSettings.sendTime;

    const autoReminderDate = new Date(followUpDate);
    autoReminderDate.setDate(autoReminderDate.getDate() + frequencyDays);

    const [hours, minutes] = sendTime.split(':').map(Number);
    autoReminderDate.setHours(hours, minutes, 0, 0);

    const autoReminder = await prisma.reminder.create({
      data: {
        customerId: data.customerId,
        type: 'AUTO_REMINDER',
        source: 'SYSTEM_AUTO',
        status: 'PENDING',
        followUpDate: autoReminderDate,
        promisedAmount: data.promisedAmount ?? customer.amount,
        note: `Automatic reminder after ${frequencyDays} days`,
        metadata: {
          frequencyDays,
          sendTime,
          sourceReminderId: reminder.id,
        },
      },
    });

    await scheduleReminderJob({
      reminder: autoReminder,
      customer,
    });

    logger.info({
      event: 'auto.reminder.created',
      reminderId: autoReminder.id,
      sourceReminderId: reminder.id,
      customerId: data.customerId,
      followUpDate: autoReminderDate,
      frequencyDays,
      sendTime,
      userId,
    });
  }

  const freshReminder = await prisma.reminder.findUnique({
    where: { id: reminder.id },
  });

  await recomputeCustomerReminderSummary(data.customerId);

  logger.info({
    event: 'reminder.created',
    reminderId: reminder.id,
    customerId: data.customerId,
    type: data.type,
    userId,
  });

  return sendSuccess(
    res,
    { reminder: mapReminder(freshReminder || reminder) },
    'Reminder created successfully',
    201
  );
});

const updateReminder = asyncHandler(async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  const { id } = reminderIdSchema.parse(req.params);
  const data = updateReminderSchema.parse(req.body);

  const existingReminder = await assertOwnedReminder(id, userId);

  const nextFollowUpDate = data.followUpDate
    ? parseDateOrThrow(
        data.followUpDate,
        RESPONSE_CODES.INVALID_DATE,
        'followUpDate'
      )
    : null;

  const updateData = {
    ...(data.status && { status: data.status }),
    ...(nextFollowUpDate && {
      followUpDate: nextFollowUpDate,
    }),
    ...(data.note !== undefined && {
      note: data.note || null,
    }),
    ...(data.status === 'COMPLETED' && {
      completedAt: new Date(),
    }),
    ...(data.status === 'RESCHEDULED' && {
      status: 'PENDING',
    }),
    ...(data.status === 'CANCELLED' && {
      completedAt: null,
    }),
  };

  const needsJobRefresh =
    !!nextFollowUpDate ||
    data.status === 'CANCELLED' ||
    data.status === 'COMPLETED' ||
    data.status === 'RESCHEDULED';

  /*
   * Remove the current BullMQ job before changing the reminder
   * state when the existing job is no longer supposed to run.
   */
  if (needsJobRefresh && existingReminder.jobId) {
    await removeReminderJob(existingReminder.jobId);
    updateData.jobId = null;
  }

  const reminder = await prisma.reminder.update({
    where: {
      id,
    },
    data: updateData,
  });

  /*
   * A received payment means the reminder has been completed.
   *
   * AUTO_REMINDER is a future action, not a completed payment.
   * Cancel the AUTO_REMINDER created from this reminder so that
   * the customer does not receive another reminder after payment.
   */
  if (
    data.status === 'COMPLETED' &&
    existingReminder.type === 'PROMISE'
  ) {
    await cancelRelatedAutoReminders(existingReminder.id);
  }

  /*
   * Rescheduling creates a fresh BullMQ job for the new date.
   */
  if (
    (nextFollowUpDate ||
      data.status === 'RESCHEDULED') &&
    reminder.status === 'PENDING'
  ) {
    const customer = await prisma.customer.findUnique({
      where: {
        id: reminder.customerId,
      },
      select: {
        id: true,
        name: true,
        phone: true,
        amount: true,
      },
    });

    if (customer) {
      await scheduleReminderJob({
        reminder,
        customer,
      });
    }
  }

  const freshReminder =
    await prisma.reminder.findUnique({
      where: {
        id: reminder.id,
      },
    });

  await recomputeCustomerReminderSummary(
    existingReminder.customerId
  );

  logger.info({
    event: 'reminder.updated',
    reminderId: id,
    userId,
    changes: Object.keys(updateData),
  });

  return sendSuccess(
    res,
    {
      reminder: mapReminder(
        freshReminder || reminder
      ),
    },
    'Reminder updated successfully'
  );
});

const deleteReminder = asyncHandler(async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  const { id } = reminderIdSchema.parse(req.params);

  const existingReminder = await assertOwnedReminder(id, userId);

  await removeReminderJob(existingReminder.jobId);
  await prisma.reminder.delete({ where: { id } });
  await recomputeCustomerReminderSummary(existingReminder.customerId);

  logger.info({ event: 'reminder.deleted', reminderId: id, userId });

  return sendSuccess(res, {}, 'Reminder deleted successfully');
});

module.exports = {
  getReminders,
  getTodayReminders,
  createReminder,
  updateReminder,
  deleteReminder,
};