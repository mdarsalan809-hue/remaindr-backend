const { Router } = require('express');
const {
  register,
  login,
  getProfile,
  updateProfileController,
} = require('../controllers/auth.controller');
const authMiddleware = require('../middleware/auth.middleware');

const router = Router();

// Public routes
router.post('/register', register);
router.post('/login', login);

// Protected routes
router.get('/me', authMiddleware, getProfile);
router.patch('/me', authMiddleware, updateProfileController);
module.exports = router;