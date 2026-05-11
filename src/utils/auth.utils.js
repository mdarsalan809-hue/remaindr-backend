const jwt = require('jsonwebtoken');

// ─── Config (validated once) ──────────────────────────────────
const JWT_SECRET = process.env.JWT_SECRET;
const ACCESS_EXPIRES_IN = process.env.ACCESS_TOKEN_EXPIRES || '15m';
const REFRESH_EXPIRES_IN = process.env.REFRESH_TOKEN_EXPIRES || '30d';

if (!JWT_SECRET) {
  throw new Error('JWT_SECRET is not configured');
}

// ─── Token Generators ─────────────────────────────────────────
const generateAccessToken = (userId) =>
  jwt.sign(
    { userId },
    JWT_SECRET,
    {
      expiresIn: ACCESS_EXPIRES_IN,
      algorithm: 'HS256',
    }
  );

const generateRefreshToken = (userId) =>
  jwt.sign(
    { userId },
    JWT_SECRET,
    {
      expiresIn: REFRESH_EXPIRES_IN,
      algorithm: 'HS256',
    }
  );

// ─── Token Verifier ───────────────────────────────────────────
const verifyToken = (token) => {
  return jwt.verify(token, JWT_SECRET);
};

// ─── Safe User Mapper ─────────────────────────────────────────
const safeUser = (user) => ({
  id: user.id,
  name: user.name,
  phone: user.phone,
  businessName: user.businessName,
  category: user.category,
  createdAt: user.createdAt,
});

// ─── Auth Response Builder ────────────────────────────────────
const buildAuthResponse = (user) => ({
  accessToken: generateAccessToken(user.id),
  refreshToken: generateRefreshToken(user.id),
  user: safeUser(user),
});

module.exports = {
  generateAccessToken,
  generateRefreshToken,
  verifyToken,
  safeUser,
  buildAuthResponse,
};