import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { getDbInfo } from './config/db.js';
import { APP_ENV, CLIENT_ORIGIN } from './config/env.js';
import adminRoutes from './routes/admin.js';
import aiRoutes from './routes/ai.js';
import authRoutes from './routes/auth.js';
import departmentRoutes from './routes/departments.js';
import overviewRoutes from './routes/overview.js';
import recordRoutes from './routes/records.js';
import uploadRoutes from './routes/uploads.js';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: CLIENT_ORIGIN.split(',').map((o) => o.trim()),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    const db = getDbInfo();
    res.json({
      status: 'ok',
      appEnv: APP_ENV,
      db,
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/overview', overviewRoutes);
  app.use('/api/departments', departmentRoutes);
  app.use('/api/departments', recordRoutes);
  app.use('/api/uploads', uploadRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/ai', aiRoutes);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err, req, res, _next) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: 'Uploaded file exceeds the 15 MB limit.' });
      }
      return res.status(400).json({ error: err.message });
    }
    if (
      err?.message === 'Only .csv, .xlsx, and .xls files are allowed.' ||
      err?.message === 'Only .csv files are allowed.'
    ) {
      return res.status(400).json({ error: err.message });
    }

    const status = err.status || 500;
    if (status >= 500) {
      console.error(
        `[IG Dashboard API] ${req.method} ${req.originalUrl} -> ${status} (${err.name || 'Error'}${err.code ? ` code=${err.code}` : ''}): ${err.message}`,
        err.stack || err,
      );
    }
    return res.status(status).json({
      error: status >= 500 ? 'Internal server error.' : err.message,
      ...(APP_ENV === 'test' && status >= 500 ? { detail: err.message } : {}),
    });
  });

  return app;
}
