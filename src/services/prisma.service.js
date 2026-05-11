const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { Pool } = require('pg');

// ─── Fail Fast ────────────────────────────────────────────────
if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not configured');
}

// ─── Connection Pool ──────────────────────────────────────────
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const adapter = new PrismaPg(pool);

// ─── Singleton Pattern ────────────────────────────────────────
const globalForPrisma = globalThis;

const prisma = globalForPrisma.prisma || new PrismaClient({ adapter });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

// ─── Graceful Shutdown ────────────────────────────────────────
const shutdown = async (signal) => {
  console.log(`[${signal}] Graceful shutdown initiated`);

  try {
    await prisma.$disconnect();
    await pool.end();
    console.log('Database connections closed');
    process.exit(0);
  } catch (err) {
    console.error('Shutdown error:', err);
    process.exit(1);
  }
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

module.exports = prisma;