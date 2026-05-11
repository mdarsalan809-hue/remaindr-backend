const { z } = require('zod');
const prisma = require('../services/prisma.service');
const asyncHandler = require('../middleware/async.handler');

// ─── Constants ────────────────────────────────────────────────
const RESPONSE_CODES = Object.freeze({
  REMINDER_NOT_FOUND: 'REMINDER_NOT_FOUND',
  CUSTOMER_NOT_FOUND: 'CUSTOMER_NOT_FOUND',
  UNAUTHORIZED:       'UNAUTHORIZED',
});

// ─── Validators ───────────────────────────────────────────────
const idSchema = z.object({
  customerId: z.string().trim().min(1),
});

const sendReminderSchema = z.object({
  customerId: z.string().trim().min(1),
  type:       z.enum(['soft', 'firm', 'final']),
});

// ─── Helpers ──────────────────────────────────────────────────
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

const assertOwnedCustomer = async (customerId, userId) => {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, userId },
    select: { id: true, name: true, phone: true },
  });

  if (!customer) {
    const err = new Error('Customer not found');
    err.statusCode = 404;
    err.code = RESPONSE_CODES.CUSTOMER_NOT_FOUND;
    throw err;
  }

  return customer;
};

const mapReminder = (r) => ({
  id:         r.id,
  customerId: r.customerId,
  type:       r.type,
  sentAt:     r.sentAt,
});

const sendSuccess = (res, data, message = 'OK', status = 200) =>
  res.status(status).json({
    success: true,
    message,
    data,
  });

// ─── Controllers ──────────────────────────────────────────────

/**
 * GET /api/reminders/:customerId
 * Get all reminders for a customer — only owner can access
 */
const getReminders = asyncHandler(async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  const { customerId } = idSchema.parse(req.params);

  // Verify ownership before fetching
  await assertOwnedCustomer(customerId, userId);

  const reminders = await prisma.reminder.findMany({
    where:   { customerId },
    orderBy: { sentAt: 'desc' },
  });

  return sendSuccess(res, {
    reminders: reminders.map(mapReminder),
  });
});

/**
 * POST /api/reminders
 * Log a reminder — only owner can send
 */
const sendReminder = asyncHandler(async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  const { customerId, type } = sendReminderSchema.parse(req.body);

  // Verify ownership before creating reminder
  const customer = await assertOwnedCustomer(customerId, userId);

  const reminder = await prisma.reminder.create({
    data: { customerId, type },
  });

  logger.info({
    event:      'reminder.sent',
    reminderId: reminder.id,
    customerId,
    type,
    userId,
  });

  // TODO: future — whatsappService.send(customer.phone, type);

  return sendSuccess(
    res,
    { reminder: mapReminder(reminder) },
    `${type} reminder logged successfully`,
    201
  );
});

module.exports = {
  getReminders,
  sendReminder,
};