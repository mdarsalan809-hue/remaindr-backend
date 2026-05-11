const jwt = require('jsonwebtoken');
const { z } = require('zod');
const { Prisma } = require('@prisma/client');
const prisma = require('./prisma.service');

// ─── Constants ────────────────────────────────────────────────
const JWT_SECRET = process.env.JWT_SECRET;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '30d';

const RESPONSE_CODES = Object.freeze({
  USER_ALREADY_EXISTS: 'USER_ALREADY_EXISTS',
  USER_NOT_FOUND: 'USER_NOT_FOUND',
  JWT_CONFIG_MISSING: 'JWT_CONFIG_MISSING',
});

// validate once at startup (not per request)
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET is not configured');
}

// reuse select (DRY)
const userSelect = {
  id: true,
  name: true,
  phone: true,
  businessName: true,
  category: true,
  createdAt: true,
};

// ─── Validators ───────────────────────────────────────────────
const phoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/\D/g, ''))
  .refine((v) => v.length >= 10 && v.length <= 15, {
    message: 'Phone must be between 10 and 15 digits',
  });

const registerSchema = z.object({
  phone: phoneSchema,
  name: z.string().trim().min(2).max(100),
  businessName: z.string().trim().min(2).max(200),
  category: z.string().trim().min(2).max(100),
});

const loginSchema = z.object({
  phone: phoneSchema,
});

// ─── Helpers ──────────────────────────────────────────────────
const logger = {
  info: (payload) => console.log('[INFO]', payload),
};

const generateToken = (userId) =>
  jwt.sign(
    { userId },
    JWT_SECRET,
    {
      expiresIn: JWT_EXPIRES_IN,
      algorithm: 'HS256',
    }
  );

const safeUser = (user) => ({
  id: user.id,
  name: user.name,
  phone: user.phone,
  businessName: user.businessName,
  category: user.category,
  createdAt: user.createdAt,
});

// ─── Services ─────────────────────────────────────────────────

// register
const registerUser = async (body) => {
  const data = registerSchema.parse(body);

  const existing = await prisma.user.findUnique({
    where: { phone: data.phone },
    select: { id: true },
  });

  if (existing) {
    const err = new Error('User already exists with this phone');
    err.statusCode = 409;
    err.code = RESPONSE_CODES.USER_ALREADY_EXISTS;
    throw err;
  }

  let user;

  try {
    user = await prisma.user.create({
      data,
      select: userSelect,
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002'
    ) {
      const error = new Error('User already exists with this phone');
      error.statusCode = 409;
      error.code = RESPONSE_CODES.USER_ALREADY_EXISTS;
      throw error;
    }
    throw err;
  }

  logger.info({
    event: 'auth.register.success',
    userId: user.id,
  });

  return user;
};

// login
const loginUser = async (phone) => {
  const { phone: normalizedPhone } = loginSchema.parse({ phone });

  const user = await prisma.user.findUnique({
    where: { phone: normalizedPhone },
    select: userSelect,
  });

  if (!user) {
    const err = new Error('No account found with this phone');
    err.statusCode = 404;
    err.code = RESPONSE_CODES.USER_NOT_FOUND;
    throw err;
  }

  logger.info({
    event: 'auth.login.success',
    userId: user.id,
  });

  return user;
};

// response builder
const buildAuthPayload = (user) => ({
  token: generateToken(user.id),
  user: safeUser(user),
});

module.exports = {
  registerUser,
  loginUser,
  buildAuthPayload,
};