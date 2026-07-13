const { Prisma } = require('@prisma/client');
const { ZodError } = require('zod');
const {
  JsonWebTokenError,
  TokenExpiredError,
} = require('jsonwebtoken');

// simple logger abstraction (swap with pino/winston later)
const logger = {
  error: (payload) => {
    console.error('[ERROR]', payload);
  },
};

const errorMiddleware = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  const isProduction = process.env.NODE_ENV === 'production';

  // structured log (ready for future logger upgrade)
  const logPayload = {
    method: req.method,
    path: req.originalUrl,
    userId: req.user?.userId || null,
    message: err.message,
    stack: err.stack,
  };

  logger.error(logPayload);

  // -------------------------------
  // Prisma Errors
  // -------------------------------
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case 'P2002':
        return res.status(409).json({
          error: 'Resource already exists',
          code: 'RESOURCE_CONFLICT',
        });

      case 'P2025':
        return res.status(404).json({
          error: 'Resource not found',
          code: 'RESOURCE_NOT_FOUND',
        });

      default:
        break;
    }
  }

  // -------------------------------
  // JWT Errors
  // -------------------------------
  if (err instanceof TokenExpiredError) {
    return res.status(401).json({
      error: 'Token expired. Please login again',
      code: 'TOKEN_EXPIRED',
    });
  }

  if (err instanceof JsonWebTokenError) {
    return res.status(401).json({
      error: 'Invalid token',
      code: 'INVALID_TOKEN',
    });
  }

  // -------------------------------
  // Validation Errors
  // -------------------------------
  if (err instanceof ZodError) {
    const issues = Array.isArray(err.issues) ? err.issues : [];

    return res.status(422).json({
      error: 'Validation failed',
      code: 'VALIDATION_ERROR',
      details: issues.map((issue) => ({
        field: Array.isArray(issue.path) ? issue.path.join('.') : '',
        message: issue.message,
      })),
    });
  }

  // -------------------------------
  // Fallback Error
  // -------------------------------
  const statusCode =
    Number.isInteger(err.statusCode) && err.statusCode >= 400
      ? err.statusCode
      : 500;

  const message =
    statusCode >= 500
      ? 'Internal server error'
      : err.message || 'Request failed';

  return res.status(statusCode).json({
    error: message,
    code: err.code || 'UNKNOWN_ERROR',
    ...(!isProduction && statusCode >= 500
      ? {
          debug: {
            message: err.message,
            stack: err.stack,
          },
        }
      : {}),
  });
};

module.exports = errorMiddleware;