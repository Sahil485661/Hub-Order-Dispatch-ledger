import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createAuthToken } from '../src/middleware/auth.js';
import { ITEM_SEED_DATA, CITY_SEED_DATA } from '../src/seed/seedData.js';
import { parseTelegramMessage } from '../src/services/geminiParser.js';
import { resolveAndExpandOrder } from '../src/services/orderParserService.js';
import { formatExcelDispatchDate, getISTCalendarParts } from '../src/utils/dateUtils.js';
import { setupInMemoryDb } from './helpers/mockMongo.js';

describe('1. Message Parsing, Unit Expansion, Lookups & Defaults', () => {
  let app;
  let authHeader;

  beforeEach(() => {
    setupInMemoryDb(ITEM_SEED_DATA, CITY_SEED_DATA);
    app = createApp();
    const token = createAuthToken({ email: 'amil@hub.local' });
    authHeader = `Bearer ${token}`;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('PAR-01: parses clean message via rule-based parser without calling LLM', async () => {
    const llmSpy = vi.fn();
    const msg = `3293772 ADANI INFRASTRUCTURE MANAGEMENT SERVICES LIMITED
1-cam 200l
Pradeep jadeja...Adipur`;

    const { parsed, meta } = await parseTelegramMessage(msg, {
      cityMasters: CITY_SEED_DATA,
      llmCaller: llmSpy,
    });

    expect(llmSpy).not.toHaveBeenCalled();
    expect(meta.provider).toBe('rules');
    expect(meta.usedFallback).toBe(false);
    expect(parsed.raNo).toBe('3293772');
    expect(parsed.customerName).toBe('ADANI INFRASTRUCTURE MANAGEMENT SERVICES LIMITED');
    expect(parsed.engineerName).toBe('Pradeep jadeja');
    expect(parsed.city).toBe('Adipur');
    expect(parsed.items).toEqual([{ rawText: 'cam 200l', qty: 1 }]);
  });

  it('PAR-02: invokes LLM fallback with strict JSON schema on unstructured prose and flags needsReview', async () => {
    const llmCaller = vi.fn().mockResolvedValue(
      JSON.stringify({
        raNo: '3293888',
        customerName: 'RELIANCE JIO INFOCOMM',
        engineerName: 'Suresh',
        city: 'Adipur',
        consignmentNo: '',
        items: [{ rawText: 'cam 200l', qty: 2 }],
      })
    );

    const messyMsg =
      'Hey please arrange urgent dispatch for Reliance Jio (RA 3293888) send two cam 200l to Suresh at Adipur site tomorrow';

    const { parsed, meta } = await parseTelegramMessage(messyMsg, {
      cityMasters: CITY_SEED_DATA,
      llmCaller,
    });

    expect(llmCaller).toHaveBeenCalledTimes(1);
    expect(meta.usedFallback).toBe(true);
    expect(meta.needsReview).toBe(true);

    const { orderPayload } = resolveAndExpandOrder(parsed, {
      itemMasters: ITEM_SEED_DATA,
      cityMasters: CITY_SEED_DATA,
      rawMessage: messyMsg,
      parserMeta: meta,
    });
    expect(orderPayload.status).toBe('DRAFT');
    expect(orderPayload.needsReview).toBe(true);
    expect(orderPayload.rows).toHaveLength(2);
  });

  it('PAR-03: rejects invalid LLM JSON, timeout, and hallucinated raNo safely', async () => {
    const messyMsg = 'Send two radios to Rajesh at Adipur';

    // Invalid JSON
    await expect(
      parseTelegramMessage(messyMsg, {
        cityMasters: CITY_SEED_DATA,
        llmCaller: async () => '{bad json',
      })
    ).rejects.toThrow(/malformed JSON/i);

    // Timeout
    await expect(
      parseTelegramMessage(messyMsg, {
        cityMasters: CITY_SEED_DATA,
        llmCaller: async () => {
          const err = new Error('Gemini request timed out');
          err.status = 504;
          throw err;
        },
      })
    ).rejects.toThrow(/timed out/i);

    // Hallucinated raNo not present in source text
    await expect(
      parseTelegramMessage(messyMsg, {
        cityMasters: CITY_SEED_DATA,
        llmCaller: async () =>
          JSON.stringify({
            raNo: '9999999',
            customerName: 'TEST',
            engineerName: 'Rajesh',
            city: 'Adipur',
            items: [{ rawText: 'radio', qty: 1 }],
          }),
      })
    ).rejects.toThrow(/hallucinated/i);
  });

  it('PAR-04: saves draft with missing RA NO. or City highlighted and blocks READY', async () => {
    const res = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({
        text: `ADANI ENTERPRISES
1-cam 200l
Eng: Rajesh Patel`,
      });

    expect(res.status).toBe(201);
    expect(res.body.order.status).toBe('DRAFT');
    expect(res.body.order.raNo).toBe('');
    expect(res.body.order.needsCityMapping).toBe(true);
    expect(res.body.order.needsReview).toBe(true);

    const readyRes = await request(app)
      .post(`/api/orders/${res.body.order._id}/ready`)
      .set('Authorization', authHeader);

    expect(readyRes.status).toBe(400);
    expect(readyRes.body.validationErrors.join(' ')).toMatch(/RA NO/i);
  });

  it('PAR-05: strips greetings, emojis, varied punctuation, and trailing dots', async () => {
    const msg = `Good morning 🙏🚚
RA NO - 3293901
Customer: TATA STEEL LTD
1-cam 200l
Eng: Pradeep jadeja.
City: Adipur.`;

    const { parsed } = await parseTelegramMessage(msg, {
      cityMasters: CITY_SEED_DATA,
    });

    expect(parsed.raNo).toBe('3293901');
    expect(parsed.customerName).toBe('TATA STEEL LTD');
    expect(parsed.engineerName).toBe('Pradeep jadeja');
    expect(parsed.city).toBe('Adipur');
  });

  it('PAR-06: blocks duplicate message submission with 409', async () => {
    const text = `3293772 ADANI INFRASTRUCTURE
1-cam 200l
Eng: Pradeep jadeja
City: Adipur`;

    const first = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({ text });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({ text });
    expect(second.status).toBe(409);
    expect(second.body.error).toMatch(/Duplicate message/i);
  });

  it('PAR-07: handles quantity formats (1-x, 2x, 2 nos, 02) and expands into unit rows', async () => {
    const res = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({
        text: `3294001 ADANI POWER
1-cam 200l
2x poe
2 nos cat6
02 cisco 1100
City: Adipur`,
      });

    expect(res.status).toBe(201);
    const { order } = res.body;
    expect(order.rows).toHaveLength(7);
    for (const row of order.rows) {
      expect(row.qty).toBe(1);
      expect(row.count).toBe(7);
    }
  });

  it('PAR-08: rejects invalid quantities (0, negative) and empty messages', async () => {
    const emptyRes = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({ text: '   \n  ' });
    expect(emptyRes.status).toBe(400);

    const zeroQtyRes = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({
        text: `3294002 TEST CO
0x cam 200l
City: Adipur`,
      });
    expect(zeroQtyRes.status).toBe(400);
    expect(zeroQtyRes.body.error).toMatch(/Invalid quantity/i);

    const negQtyRes = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({
        text: `3294003 TEST CO
cam 200l qty: -2
City: Adipur`,
      });
    expect(negQtyRes.status).toBe(400);
  });

  it('MAP-01..MAP-05 & DEF-01: resolves aliases in code, preserves Vadoadara spelling, flags unknowns, applies IST defaults', async () => {
    const res = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({
        text: `3294100 ADANI PORTS
1-CAM-200L
1-cat6
1-mystery quantum widget
City: Makarpura`,
      });

    expect(res.status).toBe(201);
    const { order } = res.body;

    // MAP-01: CAM-200L -> Cambium F 300 (B2B009504)
    expect(order.rows[0].itemDescription).toBe('Cambium F 300');
    expect(order.rows[0].itemCode).toBe('B2B009504');
    expect(order.rows[0].needsMapping).toBe(false);

    // DEF-01: passive item pre-filled NA, remarks has trailing space, partner is FabHr, IST date
    expect(order.rows[1].serialNo).toBe('NA');
    expect(order.remarks).toBe('LOC Ready ');
    expect(order.partner).toBe('FabHr');
    expect(order.raNoSend).toBe('3294100');

    // MAP-02: unknown item flagged
    expect(order.rows[2].needsMapping).toBe(true);
    expect(order.rows[2].itemCode).toBe('');

    // MAP-04: Makarpura -> Vadoadara (exact hub spelling preserved)
    expect(order.district).toBe('Vadoadara');

    // DEF-01: IST midnight boundary check (19:00 UTC = 00:30 IST next day!)
    const utcEvening = new Date('2026-01-01T19:00:00.000Z');
    const istParts = getISTCalendarParts(utcEvening);
    expect(istParts).toEqual({ year: 2026, month: 0, day: 2 });
    expect(formatExcelDispatchDate(utcEvening)).toBe('02-Jan-26');

    // MAP-05: Unknown city blocks READY
    const unknownCityRes = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({
        text: `3294101 TEST CORP
1-cam 200l
City: Atlantis`,
      });
    expect(unknownCityRes.body.order.district).toBe('');
    expect(unknownCityRes.body.order.needsCityMapping).toBe(true);

    const blockReady = await request(app)
      .post(`/api/orders/${unknownCityRes.body.order._id}/ready`)
      .set('Authorization', authHeader);
    expect(blockReady.status).toBe(400);
  });
});
