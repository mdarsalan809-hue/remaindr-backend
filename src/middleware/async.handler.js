/**
 * Wraps async route handlers to eliminate try/catch boilerplate.
 * All unhandled rejections flow to Express global error middleware.
 */
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

module.exports = asyncHandler;