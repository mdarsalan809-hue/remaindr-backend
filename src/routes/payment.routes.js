const { Router } = require('express');
const authMiddleware = require('../middleware/auth.middleware');
const {
  createPayment,
} = require('../controllers/payment.controller');

const router = Router();

router.use(authMiddleware);

router.post('/', createPayment);

module.exports = router;