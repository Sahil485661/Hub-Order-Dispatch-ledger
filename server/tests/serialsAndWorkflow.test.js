import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createAuthToken } from '../src/middleware/auth.js';
import { SerialHistory } from '../src/models/SerialHistory.js';
import { ITEM_SEED_DATA, CITY_SEED_DATA } from '../src/seed/seedData.js';
import { setupInMemoryDb } from './helpers/mockMongo.js';

describe('2. Serial Validation, History Conflicts, Inline Mapping & Workflow', () => {
  let app;
  let authHeader;

  beforeEach(() => {
    setupInMemoryDb(ITEM_SEED_DATA, CITY_SEED_DATA);
    app = createApp();
    authHeader = `Bearer ${createAuthToken({ email: 'amil@hub.local' })}`;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('SER-01 & STA-01: preserves leading-zero serials and blocks READY when missing serials', async () => {
    const parseRes = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({
        text: `3295001 ADANI GREEN
2-cam 200l
1-cat6
City: Adipur`,
      });

    const order = parseRes.body.order;
    expect(order.rows[2].serialNo).toBe('NA'); // passive pre-filled

    // Missing hardware serials -> STA-01 blocks READY
    const failReady = await request(app)
      .post(`/api/orders/${order._id}/ready`)
      .set('Authorization', authHeader);
    expect(failReady.status).toBe(400);

    // Fill leading-zero serials -> SER-01 preserves "000123"
    const updatedRows = order.rows.map((r, i) => ({
      ...r,
      serialNo: i === 0 ? '000123' : i === 1 ? '000124' : 'NA',
    }));

    await request(app)
      .patch(`/api/orders/${order._id}`)
      .set('Authorization', authHeader)
      .send({ rows: updatedRows })
      .expect(200);

    const readyRes = await request(app)
      .post(`/api/orders/${order._id}/ready`)
      .set('Authorization', authHeader);
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.order.status).toBe('READY');
    expect(readyRes.body.order.rows[0].serialNo).toBe('000123');
  });

  it('SER-02 & SER-05: blocks duplicate serials within/across orders while allowing multiple NA', async () => {
    const res1 = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({
        text: `3295010 CUST A
2-cam 200l
2-pole
City: Adipur`,
      });
    const order1 = res1.body.order;

    // Duplicate serial inside same order (case-insensitive)
    await request(app)
      .patch(`/api/orders/${order1._id}`)
      .set('Authorization', authHeader)
      .send({
        rows: order1.rows.map((r, i) => ({
          ...r,
          serialNo: i < 2 ? (i === 0 ? 'sn-abc' : ' SN-ABC ') : 'NA',
        })),
      });

    const dupInOrder = await request(app)
      .post(`/api/orders/${order1._id}/ready`)
      .set('Authorization', authHeader);
    expect(dupInOrder.status).toBe(400);
    expect(dupInOrder.body.error).toMatch(/Duplicate Serial NO/i);

    // Fix order1 to unique serials + multiple NA -> SER-05 allows multiple NA
    await request(app)
      .patch(`/api/orders/${order1._id}`)
      .set('Authorization', authHeader)
      .send({
        rows: order1.rows.map((r, i) => ({
          ...r,
          serialNo: i === 0 ? 'SN-UNIQUE-1' : i === 1 ? 'SN-UNIQUE-2' : 'NA',
        })),
      });
    await request(app)
      .post(`/api/orders/${order1._id}/ready`)
      .set('Authorization', authHeader)
      .expect(200);

    // Order 2 tries to reuse SN-UNIQUE-1 -> blocked with conflicting RA NO.
    const res2 = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({
        text: `3295011 CUST B
1-cam 200l
City: Adipur`,
      });
    const order2 = res2.body.order;
    await request(app)
      .patch(`/api/orders/${order2._id}`)
      .set('Authorization', authHeader)
      .send({ rows: [{ ...order2.rows[0], serialNo: 'sn-unique-1' }] });

    const crossConflict = await request(app)
      .post(`/api/orders/${order2._id}/ready`)
      .set('Authorization', authHeader);
    expect(crossConflict.status).toBe(400);
    expect(crossConflict.body.error).toMatch(/3295010/);
  });

  it('SER-03: flags SerialHistory conflict when serial exists under a different RA NO.', async () => {
    await SerialHistory.create({
      raNo: '3290001',
      serialNo: 'HIST-999',
      serialNoUpper: 'HIST-999',
      source: 'excel-import',
    });

    const diffRa = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({
        text: `3295020 CUST C
1-cam 200l
City: Adipur`,
      });
    await request(app)
      .patch(`/api/orders/${diffRa.body.order._id}`)
      .set('Authorization', authHeader)
      .send({ rows: [{ ...diffRa.body.order.rows[0], serialNo: 'hist-999' }] });

    const conflictRes = await request(app)
      .post(`/api/orders/${diffRa.body.order._id}/ready`)
      .set('Authorization', authHeader);
    expect(conflictRes.status).toBe(400);
    expect(conflictRes.body.error).toMatch(/3290001/);
  });

  it('SER-04: allows same (raNo, serialNo) present in imported SerialHistory (no self-conflict)', async () => {
    await SerialHistory.create({
      raNo: '3290001',
      serialNo: 'HIST-999',
      serialNoUpper: 'HIST-999',
      source: 'excel-import',
    });

    const sameRa = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({
        text: `3290001 CUST C
1-cam 200l
City: Adipur`,
      });
    await request(app)
      .patch(`/api/orders/${sameRa.body.order._id}`)
      .set('Authorization', authHeader)
      .send({ rows: [{ ...sameRa.body.order.rows[0], serialNo: 'HIST-999' }] });

    const okRes = await request(app)
      .post(`/api/orders/${sameRa.body.order._id}/ready`)
      .set('Authorization', authHeader);
    expect(okRes.status).toBe(200);
  });

  it('MAP-03: inline mapping save to ItemMaster auto-resolves future messages', async () => {
    await request(app)
      .post('/api/masters/items')
      .set('Authorization', authHeader)
      .send({
        canonicalDescription: 'Custom Fiber Mux V9',
        itemCode: 'B2B009999',
        aliases: ['custom mux v9'],
        defaultSerial: '',
      })
      .expect(201);

    const res = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({
        text: `3295030 TEST CORP
1-custom mux v9
City: Adipur`,
      });
    expect(res.status).toBe(201);
    expect(res.body.order.rows[0].itemCode).toBe('B2B009999');
    expect(res.body.order.rows[0].needsMapping).toBe(false);
  });

  it('STA-02: allows editing a PASTED order with explicit warning', async () => {
    const parseRes = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({
        text: `3295040 TEST CORP
1-cat6
City: Adipur`,
      });
    const order = parseRes.body.order;
    await request(app)
      .post(`/api/orders/${order._id}/ready`)
      .set('Authorization', authHeader)
      .expect(200);

    await request(app)
      .post('/api/orders/paste-confirm')
      .set('Authorization', authHeader)
      .send({ rowIds: [order.rows[0]._id], pasteBatchId: 'batch-sta02' })
      .expect(200);

    const editRes = await request(app)
      .patch(`/api/orders/${order._id}`)
      .set('Authorization', authHeader)
      .send({ consignmentNo: '104320156882' });

    expect(editRes.status).toBe(200);
    expect(editRes.body.order.consignmentNo).toBe('104320156882');
    expect(editRes.body.warning).toMatch(/already pasted to Excel/i);
  });
});
