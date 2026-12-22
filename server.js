require('dotenv').config();

const app = require('./src/app');
require('./src/cron/reminder.cron');

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`🚀 Remaindr server running on port ${PORT}`);
});