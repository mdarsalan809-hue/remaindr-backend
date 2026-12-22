const asyncHandler = require('../middleware/async.handler');
const prisma = require('../services/prisma.service');
const {
  registerUser,
  loginUser,
  buildAuthPayload,
  updateProfile,
} = require('../services/auth.service');

const { safeUser } = require('../utils/auth.utils');

// unified success response
const sendSuccess = (res, data, message = 'OK', status = 200) => {
  return res.status(status).json({
    success: true,
    message,
    data,
  });
};

/**
 * POST /api/auth/register
 * Register new user
 */
const register = asyncHandler(async (req, res) => {
  const user = await registerUser(req.body);

  return sendSuccess(
    res,
    buildAuthPayload(user),
    'Registered successfully',
    201
  );
});

/**
 * POST /api/auth/login
 * Login user
 */
const login = asyncHandler(async (req, res) => {
  const user = await loginUser(req.body.phone);

  return sendSuccess(
    res,
    buildAuthPayload(user),
    'Login successful'
  );
});

/**
 * GET /api/auth/me
 * Current user profile
 */
const getProfile = asyncHandler(async (req, res) => {
  const userId = req.user?.userId;

  if (!userId) {
    const err = new Error('Unauthorized');
    err.statusCode = 401;
    err.code = 'UNAUTHORIZED';
    throw err;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!user) {
    const err = new Error('User not found');
    err.statusCode = 404;
    err.code = 'USER_NOT_FOUND';
    throw err;
  }

  return sendSuccess(res, safeUser(user));
});

/**
 * PATCH /api/auth/me
 * Update current user profile
 */
const updateProfileController = asyncHandler(async (req, res) => {
  const userId = req.user?.userId;

  if (!userId) {
    const err = new Error('Unauthorized');
    err.statusCode = 401;
    err.code = 'UNAUTHORIZED';
    throw err;
  }

  const user = await updateProfile(userId, req.body);

  return sendSuccess(
    res,
    safeUser(user),
    'Profile updated successfully'
  );
});

module.exports = {
  register,
  login,
  getProfile,
  updateProfileController,
};