import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { config } from './config/env.js';
import { requireAuth } from './middleware/auth.js';
import { sanitizeNoSql } from './middleware/sanitize.js';
import {
  createLoginRateLimiter,
  createParseRateLimiter,
} from './middleware/rateLimit.js';
import { createAuthRouter } from './routes/auth.js';
import { createOrdersRouter } from './routes/orders.js';
import mastersRouter from './routes/masters.js';
import historyRouter from './routes/history.js';
import { createTelegramRouter } from './routes/telegram.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CLIENT_DIST = path.resolve(__dirname, '../../client/dist');

export function createApp({
  parseRateLimitMax,
  loginRateLimitMax,
  telegramReplyFn,
  clientDistPath = DEFAULT_CLIENT_DIST,
} = {}) {
  const app = express();
  app.set('trust proxy', 1);

  // Ultra-lightweight health probe before middleware stack (Render / uptime monitors)
  app.get('/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ ok: true, status: 'ok' });
  });

  app.use(
    helmet({
      contentSecurityPolicy: false,
    })
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || config.corsOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: true,
    })
  );

  // Lightweight API health check before JSON body parser / NoSQL sanitizer
  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: true,
      dbConnected: mongoose.connection.readyState === 1,
    });
  });

  app.use(express.json({ limit: '1mb' }));
  app.use(sanitizeNoSql);

  // Public auth & Telegram webhook routes (webhook validates secret token + chat allowlist)
  app.use(
    '/api/auth',
    createAuthRouter(
      loginRateLimitMax !== undefined
        ? { loginLimiter: createLoginRateLimiter(loginRateLimitMax) }
        : {}
    )
  );
  app.use(
    '/api/telegram',
    telegramReplyFn
      ? createTelegramRouter({ replyFn: telegramReplyFn })
      : createTelegramRouter()
  );

  // Protected API routes (SEC-01)
  app.use(
    '/api/orders',
    requireAuth,
    createOrdersRouter(
      parseRateLimitMax !== undefined
        ? { parseLimiter: createParseRateLimiter(parseRateLimitMax) }
        : {}
    )
  );
  app.use('/api/masters', requireAuth, mastersRouter);
  app.use('/api/history', requireAuth, historyRouter);

  // Serve built React app from the same Express service (architecture.md §1)
  if (fs.existsSync(clientDistPath)) {
    app.use(express.static(clientDistPath));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(clientDistPath, 'index.html'));
    });
  }

  app.use((err, _req, res, _next) => {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'Uploaded file exceeds 15MB limit.' });
    }
    const status = err.status || (err.name === 'ValidationError' ? 400 : 500);
    if (status >= 500) {
      console.error('[server] Unhandled error:', err);
    }
    return res.status(status).json({
      error: err.message || 'Internal server error',
      ...(err.existingOrderId ? { existingOrderId: err.existingOrderId, raNo: err.raNo } : {}),
    });
  });

  return app;
}
