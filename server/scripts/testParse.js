import assert from 'node:assert/strict';
import http from 'node:http';
import { config } from '../src/config/env.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { DispatchOrder } from '../src/models/DispatchOrder.js';
import { ITEM_SEED_DATA, CITY_SEED_DATA } from '../src/seed/seedData.js';
import { seedMasters } from '../src/seed/runSeed.js';
import { createApp } from '../src/app.js';
import { parseTelegramMessage } from '../src/services/geminiParser.js';
import {
  resolveAndExpandOrder,
  createDraftOrderFromMessage,
} from '../src/services/orderParserService.js';
import {
  findDuplicateSerials,
  validateOrderForReady,
} from '../src/services/orderValidation.js';

const SAMPLE_MESSAGE = `3293772 ADANI INFRASTRUCTURE MANAGEMENT SERVICES LIMITED
Cambium F300 - 2
POE - 2
Cat6 cable - 1
Pole - 2
Eng: Rajesh Patel
City: Adipur`;

const ALIAS_AND_UNMAPPED_MESSAGE = `3293773 ADANI INFRASTRUCTURE MANAGEMENT SERVICES LIMITED, cam 200l - 2, Unknown Fiber Box - 1, City: Makarpura`;

async function runWithoutDb() {
  console.log('\n--- Running offline parser + expansion + lookup test (using seed data) ---');
  const { parsed, meta } = await parseTelegramMessage(SAMPLE_MESSAGE, {
    cityMasters: CITY_SEED_DATA,
  });

  const { orderPayload: draftOrder } = resolveAndExpandOrder(parsed, {
    itemMasters: ITEM_SEED_DATA,
    cityMasters: CITY_SEED_DATA,
    rawMessage: SAMPLE_MESSAGE,
    parserMeta: meta,
  });

  verifyDraftOrder(draftOrder);
  return draftOrder;
}

function verifyDraftOrder(order) {
  assert.equal(order.raNo, '3293772', 'raNo should be 3293772');
  assert.match(
    order.customerName,
    /ADANI INFRASTRUCTURE MANAGEMENT SERVICES LIMITED/i,
    'customerName should match sample'
  );
  assert.equal(order.engineerName, 'Rajesh Patel', 'engineerName should be Rajesh Patel');
  assert.equal(order.city, 'Adipur', 'city should be Adipur');
  assert.equal(order.district, 'Kutch', 'district should map to Kutch');
  assert.equal(order.status, 'DRAFT', 'order status must be DRAFT');
  assert.equal(order.partner, 'FabHr', 'partner default should be FabHr');
  assert.equal(order.remarks, 'LOC Ready ', 'remarks default should be "LOC Ready "');

  // Expected unit expansion: 2 Cambium F 300 + 2 PoE + 1 CAT6 Cable + 2 GI Pole = 7 rows
  assert.equal(order.rows.length, 7, 'expanded unit rows should equal 7');

  for (const row of order.rows) {
    assert.equal(row.qty, 1, 'each expanded row must have qty = 1');
    assert.equal(row.count, 7, 'each expanded row must have COUN = 7');
    assert.equal(row.needsMapping, false, `row "${row.rawItemText}" should be mapped`);
    assert.ok(
      /^(B2B|B0H|NEL)/.test(row.itemCode),
      `row "${row.rawItemText}" should have a valid hub itemCode (got ${row.itemCode})`
    );
  }

  const poeRows = order.rows.filter((r) => r.itemDescription === 'Cambium F300 DC Poe');
  assert.equal(poeRows.length, 2);
  assert.equal(poeRows[0].itemCode, 'B0HADPBP2');
  assert.ok(poeRows.every((r) => r.serialNo === 'NA'), 'DC Poe should default serialNo to NA');

  const cableRows = order.rows.filter((r) => r.itemDescription === 'Cable-50');
  assert.equal(cableRows.length, 1);
  assert.equal(cableRows[0].itemCode, 'B0HLANKW2');
  assert.equal(cableRows[0].serialNo, 'NA', 'non-serialized cable should default serialNo to NA');

  const poleRows = order.rows.filter((r) => r.itemDescription === 'Pole 3 Mtr');
  assert.equal(poleRows.length, 2);
  assert.equal(poleRows[0].itemCode, 'NEL001282');
  assert.ok(poleRows.every((r) => r.serialNo === 'NA'), 'poles should default serialNo to NA');

  const radioRows = order.rows.filter((r) => r.itemDescription === 'Cambium F 300');
  assert.equal(radioRows.length, 2);
  assert.equal(radioRows[0].itemCode, 'B2B009504');
  assert.equal(radioRows[0].serialNo, '', 'serialized radio should start with blank serialNo');

  console.log('\nParsed & Expanded Draft Order:');
  console.log(
    JSON.stringify(
      {
        raNo: order.raNo,
        customerName: order.customerName,
        engineerName: order.engineerName,
        city: order.city,
        district: order.district,
        status: order.status,
        parserMeta: order.parserMeta,
        rows: order.rows.map((r, idx) => ({
          unit: idx + 1,
          count: r.count,
          itemCode: r.itemCode,
          itemDescription: r.itemDescription,
          serialNo: r.serialNo,
          qty: r.qty,
          needsMapping: r.needsMapping,
        })),
      },
      null,
      2
    )
  );
  console.log('\n[PASS] All Phase 1 parsing, unit expansion, lookup, and COUN assertions passed.');
}

async function verifyAliasAndHttp() {
  const { parsed, meta } = await parseTelegramMessage(ALIAS_AND_UNMAPPED_MESSAGE, {
    cityMasters: CITY_SEED_DATA,
  });

  const { orderPayload: order } = resolveAndExpandOrder(parsed, {
    itemMasters: ITEM_SEED_DATA,
    cityMasters: CITY_SEED_DATA,
    rawMessage: ALIAS_AND_UNMAPPED_MESSAGE,
    parserMeta: meta,
  });

  assert.equal(order.raNo, '3293773');
  assert.equal(order.city, 'Makarpura');
  assert.equal(order.district, 'Vadoadara', 'Makarpura must preserve exact "Vadoadara" spelling');
  assert.equal(order.rows.length, 3);
  assert.equal(order.rows[0].itemCode, 'B2B009504', 'cam 200l alias should map to Cambium F 300');
  assert.equal(order.rows[2].needsMapping, true, 'unknown item must flag needsMapping=true');

  // Verify Express app mounts and responds on /api/health and validates /api/orders/parse
  const app = createApp();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);

    const badParseRes = await fetch(`http://127.0.0.1:${port}/api/orders/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(badParseRes.status, 401, 'Unauthenticated /api/orders/parse must return 401');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  console.log('[PASS] Alias/unmapped edge case and Express HTTP route checks passed.');

  // Verify Phase 2 validation rules (duplicate serials, missing serials, NA allowed multiple times)
  const validRows = [
    { itemCode: 'B2B009504', itemDescription: 'Cambium F 300', serialNo: 'SN-101', needsMapping: false },
    { itemCode: 'B2B009504', itemDescription: 'Cambium F 300', serialNo: 'SN-102', needsMapping: false },
    { itemCode: 'B0HLANKW2', itemDescription: 'Cable-50', serialNo: 'NA', needsMapping: false },
    { itemCode: 'NEL001282', itemDescription: 'Pole 3 Mtr', serialNo: 'NA', needsMapping: false },
  ];
  assert.equal(findDuplicateSerials(validRows).duplicateValues.length, 0);
  assert.equal(
    validateOrderForReady({
      raNo: '3293772',
      customerName: 'ADANI',
      city: 'Adipur',
      district: 'Kutch',
      needsCityMapping: false,
      rows: validRows,
    }).valid,
    true
  );

  const dupRows = [
    { itemCode: 'B2B009504', itemDescription: 'Cambium F 300', serialNo: 'SN-101', needsMapping: false },
    { itemCode: 'B2B009504', itemDescription: 'Cambium F 300', serialNo: 'sn-101', needsMapping: false },
  ];
  assert.deepEqual(findDuplicateSerials(dupRows).duplicateValues, ['SN-101']);
  assert.equal(
    validateOrderForReady({
      raNo: '3293772',
      customerName: 'ADANI',
      city: 'Adipur',
      district: 'Kutch',
      needsCityMapping: false,
      rows: dupRows,
    }).valid,
    false
  );
  console.log('[PASS] Phase 2 orderValidation checks passed.');
}

async function main() {
  let dbConnected = false;
  let savedOrderId = null;
  try {
    await connectDB(config.mongodbUri, { serverSelectionTimeoutMS: 2500 });
    dbConnected = true;
    console.log(`[db] Connected to MongoDB`);

    const seeded = await seedMasters();
    console.log(
      `[seed] Ensured ${seeded.itemsUpserted} ItemMaster & ${seeded.citiesUpserted} CityMaster records.`
    );

    // Clean any stale identical sample order before testing
    await DispatchOrder.deleteMany({ raNo: '3293772', customerName: /ADANI INFRASTRUCTURE/i });

    const { order: savedOrder } = await createDraftOrderFromMessage(SAMPLE_MESSAGE);
    savedOrderId = savedOrder._id;
    console.log(`[db] Saved DRAFT DispatchOrder id=${savedOrderId}`);
    verifyDraftOrder(savedOrder.toObject());
  } catch (err) {
    if (!dbConnected) {
      console.warn(
        `[warn] MongoDB not reachable (${err.message}). Falling back to in-memory seed verification.`
      );
      await runWithoutDb();
    } else {
      throw err;
    }
  } finally {
    if (savedOrderId && process.env.KEEP_TEST_ORDER !== 'true') {
      await DispatchOrder.deleteOne({ _id: savedOrderId });
      console.log(`[db] Cleaned up test DispatchOrder id=${savedOrderId}`);
    }
    await verifyAliasAndHttp();
    await disconnectDB();
  }
}

main().catch((err) => {
  console.error('[FAIL] Test script error:', err);
  process.exit(1);
});
