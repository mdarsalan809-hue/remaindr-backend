const { Router } = require('express');
const authMiddleware = require('../middleware/auth.middleware');
const {
  getReminders,
  getTodayReminders,
  createReminder,
  updateReminder,
  deleteReminder,
} = require('../controllers/reminder.controller');

const router = Router();

router.use(authMiddleware);

router.get('/today', getTodayReminders);
router.get('/customer/:customerId', getReminders);
router.post('/', createReminder);
router.patch('/:id', updateReminder);
router.delete('/:id', deleteReminder);

module.exports = router;