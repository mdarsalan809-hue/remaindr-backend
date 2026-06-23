const express = require('express');
const { sendWhatsAppController } = require('../controllers/whatsapp.controller');

const router = express.Router();

router.post('/send', sendWhatsAppController);

module.exports = router;