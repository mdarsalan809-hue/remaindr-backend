const whatsappRoutes = require('./routes/whatsapp.routes');
console.log("✅ app loaded whatsapp routes");
app.use('/api/whatsapp', whatsappRoutes);
const express = require('express');
const cors = require('cors');
const errorMiddleware = require('./middleware/error.middleware');

const authRoutes = require('./routes/auth.routes');
const customerRoutes = require('./routes/customer.routes');
const reminderRoutes = require('./routes/reminder.routes');
const whatsappRoutes = require('./routes/whatsapp.routes');

const app = express();

// ─── Core Middleware ──────────────────────────────────────────
app.use(cors({
  origin: process.env.CORS_ORIGIN?.split(',') || '*',
}));

app.use(express.json({ limit: '100kb' }));

// ─── Routes ───────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/reminders', reminderRoutes);
app.use('/api/whatsapp', whatsappRoutes);

// ─── Health Check ─────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    message: 'Remaindr API Running ✅',
  });
});

// ─── 404 Handler ──────────────────────────────────────────────
app.use((req, res, next) => {
  const err = new Error('Route not found');
  err.statusCode = 404;
  err.code = 'ROUTE_NOT_FOUND';
  next(err);
});

// ─── Global Error Handler ─────────────────────────────────────
app.use(errorMiddleware);

module.exports = app;