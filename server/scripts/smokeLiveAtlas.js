import assert from 'node:assert/strict';
import request from 'supertest';
import { config } from '../src/config/env.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { createAuthToken } from '../src/middleware/auth.js';
import { DispatchOrder } from '../src/models/DispatchOrder.js';
import { SerialHistory } from '../src/models/SerialHistory.js';
import { ItemMaster } from '../src/models/ItemMaster.js';
import { CityMaster } from '../src/models/CityMaster.js';
import { seedMasters } from '../src/seed/runSeed.js';

const SAMPLE_MESSAGE = `3293772 ADANI INFRASTRUCTURE MANAGEMENT SERVICES LIMITED
1-cam 200l
1-cat6
Eng: Rajesh Patel
City: Adipur`;

async function main() {
  const rawEnvUri = (process.env.MONGO_URI || process.env.MONGODB_URI || '').trim();
  if (!rawEnvUri) {
    console.error(
      '[FAIL] Neither MONGO_URI nor MONGODB_URI is set in server/.env or process environment.'
    );
    process.exit(1);
  }

  let createdOrderId = null;
  const testSerial = `SMOKE-SN-${Date.now()}`;

  try {
    await connectDB(config.mongodbUri, { serverSelectionTimeoutMS: 10000 });
    console.log('[1/6] Connected to MongoDB.');

    const seedResult = await seedMasters();
    const [itemCount, cityCount] = await Promise.all([
      ItemMaster.countDocuments({ isActive: true }),
      CityMaster.countDocuments({ isActive: true }),
    ]);
    assert.ok(itemCount >= seedResult.itemsUpserted, 'ItemMaster count check');
    assert.ok(cityCount >= seedResult.citiesUpserted, 'CityMaster count check');
    console.log(
      `[2/6] Seeded & verified masters: ${itemCount} ItemMaster, ${cityCount} CityMaster.`
    );

    const app = createApp();
    const authHeader = `Bearer ${createAuthToken({ email: config.operatorEmail })}`;

    // Ensure no leftover order blocks duplicate-message check
    await DispatchOrder.deleteMany({ raNo: '3293772', customerName: /ADANI INFRASTRUCTURE/i });

    const parseRes = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({ text: SAMPLE_MESSAGE });
    assert.equal(parseRes.status, 201, `Parse failed: ${JSON.stringify(parseRes.body)}`);
    const order = parseRes.body.order;
    createdOrderId = order._id;
    assert.equal(order.raNo, '3293772');
    assert.equal(order.district, 'Kutch');
    assert.equal(order.rows.length, 2);
    console.log(`[3/6] Parsed sample order id=${createdOrderId} (status=${order.status}).`);

    // Fill serial on hardware row & mark READY
    const updatedRows = order.rows.map((r) =>
      r.isNonSerialized ? r : { ...r, serialNo: testSerial }
    );
    await request(app)
      .patch(`/api/orders/${createdOrderId}`)
      .set('Authorization', authHeader)
      .send({ consignmentNo: '104320156882', rows: updatedRows })
      .expect(200);

    const readyRes = await request(app)
      .post(`/api/orders/${createdOrderId}/ready`)
      .set('Authorization', authHeader);
    assert.equal(readyRes.status, 200, `Mark READY failed: ${JSON.stringify(readyRes.body)}`);
    assert.equal(readyRes.body.order.status, 'READY');
    console.log('[4/6] Marked order READY in MongoDB.');

    // Export A-T TSV
    const tsvRes = await request(app)
      .get('/api/orders/export.tsv')
      .set('Authorization', authHeader);
    assert.equal(tsvRes.status, 200);
    const matchingLines = tsvRes.text
      .split('\n')
      .filter((line) => line.includes('3293772'));
    assert.equal(matchingLines.length, 2, 'Expected 2 exported TSV rows for RA 3293772');
    assert.equal(matchingLines[0].split('\t').length, 20, 'Expected 20 A-T columns');
    console.log('[5/6] Exported A-T TSV verified (20 columns, 2 rows).');

    // Confirm paste -> verify PASTED -> Undo last paste -> verify READY
    const rowIds = readyRes.body.order.rows.map((r) => r._id);
    const batchId = `smoke-batch-${Date.now()}`;
    const confirmRes = await request(app)
      .post('/api/orders/paste-confirm')
      .set('Authorization', authHeader)
      .send({ rowIds, pasteBatchId: batchId });
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.body.markedCount, 2);

    const afterConfirm = await DispatchOrder.findById(createdOrderId).lean();
    assert.equal(afterConfirm.status, 'PASTED');

    const undoRes = await request(app)
      .post('/api/orders/undo-paste')
      .set('Authorization', authHeader);
    assert.equal(undoRes.status, 200);
    assert.equal(undoRes.body.revertedBatchId, batchId);

    const afterUndo = await DispatchOrder.findById(createdOrderId).lean();
    assert.equal(afterUndo.status, 'READY');
    console.log('[6/6] Confirm paste & undo last paste verified.');
  } finally {
    if (createdOrderId) {
      await DispatchOrder.deleteOne({ _id: createdOrderId });
    }
    await SerialHistory.deleteMany({ serialNoUpper: testSerial.toUpperCase() });
    await disconnectDB();
    console.log('[cleanup] Removed smoke test order & serial history records.');
  }
}

main().catch((err) => {
  console.error('[FAIL] Live MongoDB smoke test failed:', err);
  process.exit(1);
});
