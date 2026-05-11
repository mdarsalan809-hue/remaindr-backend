const { z } = require('zod');
const { Prisma } = require('@prisma/client');
const prisma = require('../services/prisma.service');
const asyncHandler = require('../middleware/async.handler');

// ─── Constants ────────────────────────────────────────────────
const RESPONSE_CODES = Object.freeze({
  CUSTOMER_NOT_FOUND: 'CUSTOMER_NOT_FOUND',
  CUSTOMER_ALREADY_EXISTS: 'CUSTOMER_ALREADY_EXISTS',
  UNAUTHORIZED: 'UNAUTHORIZED',
  NO_UPDATE_DATA: 'NO_UPDATE_DATA',
});

// ─── Validators ───────────────────────────────────────────────
const phoneSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/\D/g, ''))
  .refine((value) => value.length >= 10 && value.length <= 15, {
    message: 'Phone must be between 10 and 15 digits',
  });

const idSchema = z.object({
  id: z.string().trim().min(1),
});

const baseCustomerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: phoneSchema,
  amount: z.number().positive(),
});

const addCustomerSchema = baseCustomerSchema;

const updateCustomerSchema = baseCustomerSchema
  .extend({
    daysOver: z.number().int().min(0).optional(),
  })
  .partial();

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

const assertOwnedCustomerExists = async (id, userId) => {
  const customer = await prisma.customer.findFirst({
    where: { id, userId },
    select: { id: true },
  });

  if (!customer) {
    const err = new Error('Customer not found');
    err.statusCode = 404;
    err.code = RESPONSE_CODES.CUSTOMER_NOT_FOUND;
    throw err;
  }

  return customer;
};

const mapCustomer = (customer) => ({
  id: customer.id,
  name: customer.name,
  phone: customer.phone,
  amount: customer.amount,
  daysOver: customer.daysOver,
  createdAt: customer.createdAt,
  updatedAt: customer.updatedAt,
  ...(customer.reminders ? { reminders: customer.reminders } : {}),
});

const sendSuccess = (res, data = {}, message = null, status = 200) => {
  return res.status(status).json({
    success: true,
    ...(message ? { message } : {}),
    data,
  });
};

const sendError = (res, status, error, code) => {
  return res.status(status).json({
    success: false,
    error,
    code,
  });
};

// ─── Controllers ──────────────────────────────────────────────

// GET /api/customers
const getCustomers = asyncHandler(async (req, res) => {
  const userId = getAuthenticatedUserId(req);

  const customers = await prisma.customer.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    include: {
      reminders: {
        orderBy: { sentAt: 'desc' },
        take: 1,
      },
    },
  });

  return sendSuccess(res, {
    customers: customers.map(mapCustomer),
  });
});

// GET /api/customers/:id
const getCustomerById = asyncHandler(async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  const { id } = idSchema.parse(req.params);

  const customer = await prisma.customer.findFirst({
    where: { id, userId },
    include: {
      reminders: {
        orderBy: { sentAt: 'desc' },
      },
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

  return sendSuccess(res, {
    customer: mapCustomer(customer),
  });
});

// POST /api/customers
const addCustomer = asyncHandler(async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  const data = addCustomerSchema.parse(req.body);

  const exists = await prisma.customer.findFirst({
    where: { userId, phone: data.phone },
    select: { id: true },
  });

  if (exists) {
    return sendError(
      res,
      409,
      'Customer with this phone already exists',
      RESPONSE_CODES.CUSTOMER_ALREADY_EXISTS
    );
  }

  let customer;

  try {
    customer = await prisma.customer.create({
      data: {
        ...data,
        userId,
        daysOver: 0,
      },
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002'
    ) {
      return sendError(
        res,
        409,
        'Customer with this phone already exists',
        RESPONSE_CODES.CUSTOMER_ALREADY_EXISTS
      );
    }

    throw err;
  }

  logger.info({
    event: 'customer.created',
    customerId: customer.id,
    userId,
  });

  return sendSuccess(
    res,
    { customer: mapCustomer(customer) },
    'Customer added successfully',
    201
  );
});

// PATCH /api/customers/:id
const updateCustomer = asyncHandler(async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  const { id } = idSchema.parse(req.params);
  const data = updateCustomerSchema.parse(req.body);

  if (Object.keys(data).length === 0) {
    return sendError(
      res,
      400,
      'At least one field is required',
      RESPONSE_CODES.NO_UPDATE_DATA
    );
  }

  await assertOwnedCustomerExists(id, userId);

  if (data.phone) {
    const conflict = await prisma.customer.findFirst({
      where: {
        userId,
        phone: data.phone,
        NOT: { id },
      },
      select: { id: true },
    });

    if (conflict) {
      return sendError(
        res,
        409,
        'Another customer with this phone exists',
        RESPONSE_CODES.CUSTOMER_ALREADY_EXISTS
      );
    }
  }

  const customer = await prisma.customer.update({
    where: { id },
    data,
  });

  logger.info({
    event: 'customer.updated',
    customerId: id,
    userId,
    updatedFields: Object.keys(data),
  });

  return sendSuccess(
    res,
    { customer: mapCustomer(customer) },
    'Customer updated successfully'
  );
});

// DELETE /api/customers/:id
const deleteCustomer = asyncHandler(async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  const { id } = idSchema.parse(req.params);

  await assertOwnedCustomerExists(id, userId);

  await prisma.customer.delete({
    where: { id },
  });

  logger.info({
    event: 'customer.deleted',
    customerId: id,
    userId,
  });

  return sendSuccess(res, {}, 'Customer deleted successfully');
});

module.exports = {
  getCustomers,
  getCustomerById,
  addCustomer,
  updateCustomer,
  deleteCustomer,
};