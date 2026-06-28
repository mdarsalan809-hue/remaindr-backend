console.log("✅ whatsapp.routes.js loaded");
const express = require('express');
const {
  sendWhatsAppController,
  verifyWebhookController,
  receiveWebhookController,
} = require('../controllers/whatsapp.controller');

const router = express.Router();

router.post('/send', sendWhatsAppController);

router.get('/webhook', verifyWebhookController);
router.post('/webhook', receiveWebhookController);

module.exports = router;