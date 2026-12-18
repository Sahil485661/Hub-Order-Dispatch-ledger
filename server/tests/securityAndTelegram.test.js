import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { config } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { createAuthToken } from '../src/middleware/auth.js';
import { DispatchOrder } from '../src/models/DispatchOrder.js';
import { ITEM_SEED_DATA, CITY_SEED_DATA } from '../src/seed/seedData.js';
import { setupInMemoryDb } from './helpers/mockMongo.js';

describe('4. Auth, Telegram Security, Rate Limiting & Injection Guards', () => {
  let app;
  let authHeader;
  let telegramReplyMock;

  beforeEach(() => {
    setupInMemoryDb(ITEM_SEED_DATA, CITY_SEED_DATA);
    config.telegramWebhookSecret = 'test-tg-secret';
    config.telegramAllowedChatIds = ['1001', '1002'];
    telegramReplyMock = vi.fn().mockResolvedValue(undefined);
    app = createApp({
      parseRateLimitMax: 3,
      telegramReplyFn: telegramReplyMock,
    });
    authHeader = `Bearer ${createAuthToken({ email: 'amil@hub.local' })}`;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('SEC-01: returns 401 Unauthorized on unauthenticated /api/orders, /api/masters, and /api/history', async () => {
    await request(app).get('/api/orders').expect(401);
    await request(app).post('/api/orders/parse').send({ text: 'test' }).expect(401);
    await request(app).get('/api/masters/items').expect(401);
    await request(app).get('/api/history').expect(401);

    // Authenticated login succeeds and sets cookie / returns token
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: config.operatorEmail, password: config.operatorPassword });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.token).toBeTruthy();
  });

  it('SEC-02: rejects Telegram webhook with missing/wrong secret token (401) or non-allowlisted chat.id (403)', async () => {
    const payload = {
      update_id: 5001,
      message: {
        message_id: 10,
        chat: { id: 1001 },
        text: '3298001 ADANI\n1-cam 200l\nCity: Adipur',
      },
    };

    // Missing secret token -> 401
    await request(app).post('/api/telegram/webhook').send(payload).expect(401);

    // Wrong secret token -> 401
    await request(app)
      .post('/api/telegram/webhook')
      .set('X-Telegram-Bot-Api-Secret-Token', 'wrong')
      .send(payload)
      .expect(401);

    // Non-allowlisted chat.id -> 403
    await request(app)
      .post('/api/telegram/webhook')
      .set('X-Telegram-Bot-Api-Secret-Token', 'test-tg-secret')
      .send({
        ...payload,
        message: { ...payload.message, chat: { id: 999999 } },
      })
      .expect(403);

    expect(await DispatchOrder.countDocuments()).toBe(0);
  });

  it('SEC-03: deduplicates Telegram update_id retries and replies with review link only (no PII)', async () => {
    const payload = {
      update_id: 77701,
      message: {
        message_id: 42,
        chat: { id: 1001 },
        text: '3298002 SECRET CUSTOMER CORP\n1-cam 200l\nEng: Secret Engineer\nCity: Adipur',
      },
    };

    const first = await request(app)
      .post('/api/telegram/webhook')
      .set('X-Telegram-Bot-Api-Secret-Token', 'test-tg-secret')
      .send(payload);
    expect(first.status).toBe(201);
    expect(telegramReplyMock).toHaveBeenCalledTimes(1);

    // M-04: Bot reply must not leak customer or engineer name
    const replyText = telegramReplyMock.mock.calls[0][1];
    expect(replyText).toContain('/orders/');
    expect(replyText).not.toContain('SECRET CUSTOMER CORP');
    expect(replyText).not.toContain('Secret Engineer');

    // Retry with same update_id -> deduplicated, still only 1 order
    const retry = await request(app)
      .post('/api/telegram/webhook')
      .set('X-Telegram-Bot-Api-Secret-Token', 'test-tg-secret')
      .send(payload);
    expect(retry.status).toBe(200);
    expect(retry.body.deduplicated).toBe(true);
    expect(await DispatchOrder.countDocuments()).toBe(1);
  });

  it('SEC-04: enforces rate limiting and strips NoSQL $ operators', async () => {
    // NoSQL operator injection sanitized from query/body
    const nosqlRes = await request(app)
      .get('/api/orders?status[$ne]=null')
      .set('Authorization', authHeader);
    expect(nosqlRes.status).toBe(200);

    // Rate limiter triggers 429 after max=3 requests to /api/orders/parse
    for (let i = 0; i < 3; i += 1) {
      await request(app)
        .post('/api/orders/parse')
        .set('Authorization', authHeader)
        .send({ text: `329810${i} TEST\n1-cat6\nCity: Adipur` })
        .expect(201);
    }

    const limited = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({ text: '3298199 TEST\n1-cat6\nCity: Adipur' });
    expect(limited.status).toBe(429);
  });

  it('Single-service static serving: serves built client/dist SPA index.html when present', async () => {
    const htmlRes = await request(app).get('/');
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers['content-type']).toMatch(/text\/html/);
    expect(htmlRes.text).toContain('<div id="root"></div>');
  });

  it('Lightweight health endpoints: /health and /api/health return 200 OK without auth or DB queries', async () => {
    const res1 = await request(app).get('/health');
    expect(res1.status).toBe(200);
    expect(res1.body).toEqual({ ok: true, status: 'ok' });

    const res2 = await request(app).get('/api/health');
    expect(res2.status).toBe(200);
    expect(res2.body.ok).toBe(true);
    expect(typeof res2.body.dbConnected).toBe('boolean');
  });
});
