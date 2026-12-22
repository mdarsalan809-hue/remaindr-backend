require('dotenv').config();

const { sendWhatsAppMessage } = require('./src/services/whatsapp.service');

(async () => {
  try {
    const response = await sendWhatsAppMessage({
      to: '917631440648',
      templateName: 'payment_reminder',
      languageCode: 'en_US',
      templateParams: [
        'Arsh',
        '5000',
        '13 Jul 2026',
      ],
    });

    console.log('\n✅ SUCCESS');
    console.log(JSON.stringify(response, null, 2));
  } catch (err) {
    console.error('\n❌ FAILED');
    console.error(err.message);
  }

  process.exit();
})();