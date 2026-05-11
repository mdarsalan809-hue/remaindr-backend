const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  throw new Error('JWT_SECRET is not configured');
}

const authMiddleware = (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    // ─── Token Presence ─────────────────────────────
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized — token missing',
        code: 'TOKEN_MISSING',
      });
    }

    const [, token] = authHeader.split(' ');

    // ─── Verify Token ───────────────────────────────
    const decoded = jwt.verify(token, JWT_SECRET, {
      algorithms: ['HS256'],
    });

    // ─── Payload Validation ─────────────────────────
    if (!decoded || !decoded.userId) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized — invalid token payload',
        code: 'TOKEN_INVALID_PAYLOAD',
      });
    }

    req.user = {
      userId: decoded.userId,
    };

    return next();
  } catch (err) {
    // ─── Token Expired ──────────────────────────────
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        error: 'Token expired',
        code: 'TOKEN_EXPIRED',
      });
    }

    // ─── Invalid Token ──────────────────────────────
    return res.status(401).json({
      success: false,
      error: 'Unauthorized — invalid token',
      code: 'TOKEN_INVALID',
    });
  }
};

module.exports = authMiddleware;