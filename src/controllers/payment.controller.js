const { z } = require('zod');
const prisma = require('../services/prisma.service');
const asyncHandler = require('../middleware/async.handler');

const RESPONSE_CODES = Object.freeze({
  CUSTOMER_NOT_FOUND: 'CUSTOMER_NOT_FOUND',
  UNAUTHORIZED: 'UNAUTHORIZED',
  INVALID_PAYMENT: 'INVALID_PAYMENT',
});

const paymentSchema = z.object({
  customerId: z.string().trim().min(1),
  amount: z.number().int().positive(),
  paymentMethod: z.enum([
    'CASH',
    'UPI',
    'BANK_TRANSFER',
    'CARD',
    'OTHER',
  ]),
  receivedAt: z.string().datetime().optional(),
  note: z.string().trim().max(500).optional(),
});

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

const sendSuccess = (res, data, message = 'OK', status = 200) =>
  res.status(status).json({
    success: true,
    message,
    data,
  });

const sendError = (res, status, error, code) =>
  res.status(status).json({
    success: false,
    error,
    code,
  });

// POST /api/payments
const createPayment = asyncHandler(async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  const data = paymentSchema.parse(req.body);

  const customer = await prisma.customer.findFirst({
    where: {
      id: data.customerId,
      userId,
    },
    select: {
      id: true,
      name: true,
      amount: true,
    },
  });

  if (!customer) {
    return sendError(
      res,
      404,
      'Customer not found',
      RESPONSE_CODES.CUSTOMER_NOT_FOUND
    );
  }

  const paymentSummary = await prisma.payment.aggregate({
    where: {
      customerId: customer.id,
    },
    _sum: {
      amount: true,
    },
  });

  const totalPaid = paymentSummary._sum.amount ?? 0;
  const amountDue = customer.amount - totalPaid;

  if (amountDue <= 0) {
    return sendError(
      res,
      400,
      'Customer has no outstanding amount',
      RESPONSE_CODES.INVALID_PAYMENT
    );
  }

  if (data.amount > amountDue) {
    return sendError(
      res,
      400,
      `Payment amount cannot exceed remaining amount of ₹${amountDue}`,
      RESPONSE_CODES.INVALID_PAYMENT
    );
  }

  const payment = await prisma.payment.create({
    data: {
      customerId: customer.id,
      amount: data.amount,
      paymentMethod: data.paymentMethod,
      receivedAt: data.receivedAt
        ? new Date(data.receivedAt)
        : new Date(),
      note: data.note || null,
    },
  });

  const newTotalPaid = totalPaid + payment.amount;
  const newAmountDue = customer.amount - newTotalPaid;

  const paymentStatus =
    newAmountDue === 0
      ? 'PAID'
      : newTotalPaid > 0
        ? 'PARTIAL'
        : 'PENDING';

  return sendSuccess(
    res,
    {
      payment,
      summary: {
        originalAmount: customer.amount,
        totalPaid: newTotalPaid,
        amountDue: newAmountDue,
        paymentStatus,
      },
    },
    'Payment recorded successfully',
    201
  );
});

module.exports = {
  createPayment,
};