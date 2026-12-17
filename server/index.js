import fs from 'node:fs/promises';
import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase, getDbInfo } from './config/db.js';
import { APP_ENV, PORT, STORAGE_BASE_DIR } from './config/env.js';
import { ensureDefaultDepartments } from './services/auditService.js';

async function start() {
  console.log(`[IG Dashboard API] Initializing server (env: ${APP_ENV}, port: ${PORT})...`);
  await fs.mkdir(STORAGE_BASE_DIR, { recursive: true });
  const conn = await connectDatabase();
  await ensureDefaultDepartments();

  const app = createApp();
  const server = app.listen(PORT, () => {
    const dbInfo = getDbInfo();
    const modeLabel = dbInfo.usingMemoryServer ? 'in-memory' : 'external';
    console.log(
      `[IG Dashboard API] Running on http://localhost:${PORT} (env: ${APP_ENV}, db: ${conn.name}, mode: ${modeLabel})`,
    );
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[IG Dashboard API] Port ${PORT} is already in use.`);
    } else {
      console.error('[IG Dashboard API] HTTP server error:', err.message);
    }
    process.exit(1);
  });

  const shutdown = async (signal) => {
    console.log(`[IG Dashboard API] Received ${signal}, shutting down...`);
    server.close(async () => {
      await disconnectDatabase().catch(() => {});
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((err) => {
  console.error('[IG Dashboard API] Failed to start backend server:', err.message);
  if (err.cause) {
    console.error('[IG Dashboard API] Root cause:', err.cause.message);
  }
  process.exit(1);
});
