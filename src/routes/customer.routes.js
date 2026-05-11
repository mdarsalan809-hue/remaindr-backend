const { Router } = require('express');
const {
  getCustomers,
  getCustomerById,
  addCustomer,
  updateCustomer,
  deleteCustomer,
} = require('../controllers/customer.controller');
const authMiddleware = require('../middleware/auth.middleware');

const router = Router();

// Protect all customer routes
router.use(authMiddleware);

router.get('/', getCustomers);
router.get('/:id', getCustomerById);
router.post('/', addCustomer);
router.patch('/:id', updateCustomer);
router.delete('/:id', deleteCustomer);

module.exports = router;