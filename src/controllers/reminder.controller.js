const { z } = require('zod');
const prisma = require('../services/prisma.service');
const asyncHandler = require('../middleware/async.handler');

const RESPONSE_CODES = Object.freeze({
  REMINDER_NOT_FOUND: 'REMINDER_NOT_FOUND',
  CUSTOMER_NOT_FOUND: 'CUSTOMER_NOT_FOUND',
  UNAUTHORIZED: 'UNAUTHORIZED',
  INVALID_DATE: 'INVALID_DATE',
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

const assertOwnedCustomer = async (customerId, userId) => {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, userId },
    select: { id: true, name: true, phone: true, amount: true },
  });

  if (!customer) {
    const err = new Error('Customer not found');
    err.statusCode = 404;
    err.code = RESPONSE_CODES.CUSTOMER_NOT_FOUND;
    throw err;
  }

  return customer;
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
});

const sendSuccess = (res, data, message = 'OK', status = 200) =>
  res.status(status).json({ success: true, message, data });

const recomputeCustomerReminderSummary = async (customerId) => {
  const [nextPendingReminder, latestPromiseReminder] = await prisma.$transaction([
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
  ]);

  await prisma.customer.update({
    where: { id: customerId },
    data: {
      nextFollowUpAt: nextPendingReminder?.followUpDate ?? null,
      lastPromiseDate: latestPromiseReminder?.promiseDate ?? null,
    },
  });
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

  await assertOwnedCustomer(data.customerId, userId);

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
    { reminder: mapReminder(reminder) },
    'Reminder created successfully',
    201
  );
});

const updateReminder = asyncHandler(async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  const { id } = reminderIdSchema.parse(req.params);
  const data = updateReminderSchema.parse(req.body);

  const existingReminder = await assertOwnedReminder(id, userId);

  const updateData = {
    ...(data.status && { status: data.status }),
    ...(data.followUpDate && {
      followUpDate: parseDateOrThrow(
        data.followUpDate,
        RESPONSE_CODES.INVALID_DATE,
        'followUpDate'
      ),
    }),
    ...(data.note !== undefined && { note: data.note || null }),
    ...(data.status === 'COMPLETED' && { completedAt: new Date() }),
    ...(data.status === 'RESCHEDULED' && { sentAt: new Date() }),
  };

  const reminder = await prisma.reminder.update({
    where: { id },
    data: updateData,
  });

  await recomputeCustomerReminderSummary(existingReminder.customerId);

  logger.info({
    event: 'reminder.updated',
    reminderId: id,
    userId,
    changes: Object.keys(updateData),
  });

  return sendSuccess(
    res,
    { reminder: mapReminder(reminder) },
    'Reminder updated successfully'
  );
});

const deleteReminder = asyncHandler(async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  const { id } = reminderIdSchema.parse(req.params);

  const existingReminder = await assertOwnedReminder(id, userId);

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