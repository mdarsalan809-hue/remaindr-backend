const { Router } = require('express');
const {
  getReminders,
  sendReminder,
} = require('../controllers/reminder.controller');
const authMiddleware = require('../middleware/auth.middleware');

const router = Router();

// Protect all reminder routes
router.use(authMiddleware);

router.get('/:customerId', getReminders);
router.post('/', sendReminder);

module.exports = router;