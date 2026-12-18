import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createAuthToken } from '../src/middleware/auth.js';
import { SerialHistory } from '../src/models/SerialHistory.js';
import { ITEM_SEED_DATA, CITY_SEED_DATA } from '../src/seed/seedData.js';
import { AMIL_HEADERS } from '../src/services/excelService.js';
import { setupInMemoryDb } from './helpers/mockMongo.js';

async function buildSampleWorkbookBuffer(rows = [], headers = AMIL_HEADERS) {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Sheet1');
  sheet.addRow(headers);
  for (const r of rows) {
    sheet.addRow(r);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('3. TSV Hand-Off, Confirm/Undo & Read-only History Import', () => {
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

  async function createReadyOrder(raNo, { consignmentNo = '104320156882', serial = '000123' } = {}) {
    const parsed = await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({
        text: `${raNo} ADANI\tINFRA\n1-cam 200l\n1-cat6\nEng: Rajesh\nCity: Makarpura`,
        dispatchDate: '2026-01-02T10:00:00+05:30',
      });
    const order = parsed.body.order;

    await request(app)
      .patch(`/api/orders/${order._id}`)
      .set('Authorization', authHeader)
      .send({
        consignmentNo,
        customerName: 'ADANI\tINFRA\nLTD',
        rows: [
          { ...order.rows[0], serialNo: serial },
          { ...order.rows[1], serialNo: 'NA' },
        ],
      });

    const ready = await request(app)
      .post(`/api/orders/${order._id}/ready`)
      .set('Authorization', authHeader)
      .expect(200);
    return ready.body.order;
  }

  it('EXP-01..EXP-03: exports 20-col A-T TSV (no header), DD-MMM-YY, string serial/consignment, blank P-S, READY+unpasted only', async () => {
    // Draft order must be excluded (EXP-03)
    await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({ text: `3299000 DRAFT CO\n1-cat6\nCity: Adipur` });

    await createReadyOrder('3296001');

    const tsvRes = await request(app)
      .get('/api/orders/export.tsv')
      .set('Authorization', authHeader);

    expect(tsvRes.status).toBe(200);
    const lines = tsvRes.text.split('\n');
    expect(lines).toHaveLength(2); // no header row, only 2 rows from READY order

    const cols0 = lines[0].split('\t');
    expect(cols0).toHaveLength(20); // A-T
    expect(cols0[0]).toBe('02-Jan-26'); // A: DD-MMM-YY IST
    expect(cols0[1]).toBe('2'); // B: COUN = 2
    expect(cols0[2]).toBe('3296001'); // C: RA NO.1
    expect(cols0[3]).toBe('3296001'); // D: RA NO. Send
    expect(cols0[4]).toBe('ADANI INFRA LTD'); // E: tabs/newlines stripped
    expect(cols0[5]).toBe('B2B009504'); // F: Item Code
    expect(cols0[6]).toBe('Cambium F 300'); // G: Item Description
    expect(cols0[7]).toBe('000123'); // H: Serial NO. preserving leading zeros
    expect(cols0[8]).toBe('1'); // I: QTY
    expect(cols0[10]).toBe('Vadoadara'); // K: District exact spelling
    expect(cols0[13]).toBe('104320156882'); // N: 12-digit Consignment preserved
    expect(cols0[14]).toBe('LOC Ready '); // O: trailing space preserved
    expect(cols0[15]).toBe(''); // P
    expect(cols0[16]).toBe(''); // Q
    expect(cols0[17]).toBe(''); // R
    expect(cols0[18]).toBe(''); // S
    expect(cols0[19]).toBe('FabHr'); // T
  });

  it('HND-01..HND-03: copy without confirm returns same rows; confirm is idempotent; undo reverts latest batch only', async () => {
    const order1 = await createReadyOrder('3296101', { serial: 'SN-B1' });
    const order2 = await createReadyOrder('3296102', { serial: 'SN-B2' });

    // HND-01: Copy twice without confirm -> same 4 rows
    const copy1 = await request(app)
      .get('/api/orders/export-payload')
      .set('Authorization', authHeader);
    const copy2 = await request(app)
      .get('/api/orders/export-payload')
      .set('Authorization', authHeader);
    expect(copy1.body.rowCount).toBe(4);
    expect(copy2.body.rowCount).toBe(4);

    // HND-02: Confirm batch 1 (order1) twice with same pasteBatchId -> idempotent
    const batch1Ids = order1.rows.map((r) => r._id);
    const confirm1 = await request(app)
      .post('/api/orders/paste-confirm')
      .set('Authorization', authHeader)
      .send({ rowIds: batch1Ids, pasteBatchId: 'batch-1' });
    expect(confirm1.body.markedCount).toBe(2);
    expect(confirm1.body.alreadyConfirmed).toBe(false);

    const confirm1Dup = await request(app)
      .post('/api/orders/paste-confirm')
      .set('Authorization', authHeader)
      .send({ rowIds: batch1Ids, pasteBatchId: 'batch-1' });
    expect(confirm1Dup.body.alreadyConfirmed).toBe(true);
    expect(confirm1Dup.body.markedCount).toBe(2);

    // Confirm batch 2 (order2) slightly later
    await new Promise((r) => setTimeout(r, 10));
    await request(app)
      .post('/api/orders/paste-confirm')
      .set('Authorization', authHeader)
      .send({ rowIds: order2.rows.map((r) => r._id), pasteBatchId: 'batch-2' })
      .expect(200);

    const afterBoth = await request(app)
      .get('/api/orders/export-payload')
      .set('Authorization', authHeader);
    expect(afterBoth.body.rowCount).toBe(0);

    // HND-03: Undo last paste -> ONLY batch-2 reverts to READY; batch-1 stays PASTED
    const undoRes = await request(app)
      .post('/api/orders/undo-paste')
      .set('Authorization', authHeader);
    expect(undoRes.status).toBe(200);
    expect(undoRes.body.revertedBatchId).toBe('batch-2');
    expect(undoRes.body.revertedCount).toBe(2);

    const afterUndo = await request(app)
      .get('/api/orders/export-payload')
      .set('Authorization', authHeader);
    expect(afterUndo.body.rowCount).toBe(2);
    expect(afterUndo.body.raNos).toEqual(['3296102']);
  });

  it('HIS-01 & HIS-02: imports amil.xlsx idempotently (skipping NA) and rejects invalid headers cleanly', async () => {
    const validBuf = await buildSampleWorkbookBuffer([
      ['02-Jan-26', 2, '3297001', '3297001', 'ADANI', 'B2B009504', 'Cambium F 300', '000555', 1],
      ['02-Jan-26', 2, '3297001', '3297001', 'ADANI', 'B2B001010', 'CAT6 Cable', 'NA', 1],
    ]);

    const first = await request(app)
      .post('/api/history/import')
      .set('Authorization', authHeader)
      .attach('file', validBuf, 'amil.xlsx');

    expect(first.status).toBe(200);
    expect(first.body.summary.inserted).toBe(1);
    expect(first.body.summary.alreadyKnown).toBe(0);
    expect(first.body.summary.skippedNA).toBe(1);

    // Second import -> idempotent
    const second = await request(app)
      .post('/api/history/import')
      .set('Authorization', authHeader)
      .attach('file', validBuf, 'amil.xlsx');
    expect(second.status).toBe(200);
    expect(second.body.summary.inserted).toBe(0);
    expect(second.body.summary.alreadyKnown).toBe(1);

    // HIS-02: Wrong headers rejected without mutating existing history
    const badBuf = await buildSampleWorkbookBuffer(
      [['foo', 'bar']],
      ['Wrong1', 'Wrong2', 'Wrong3']
    );
    const badRes = await request(app)
      .post('/api/history/import')
      .set('Authorization', authHeader)
      .attach('file', badBuf, 'bad.xlsx');
    expect(badRes.status).toBe(400);
    expect(await SerialHistory.countDocuments()).toBe(1);
  });

  it('XLSX-01 & XLSX-02: downloads styled master .xlsx & appends highlighted new rows onto uploaded master .xlsx', async () => {
    // Seed an already-pasted order and a new READY order
    const pastedOrder = await createReadyOrder('3296501', { serial: 'SN-OLD-1' });
    await request(app)
      .post('/api/orders/paste-confirm')
      .set('Authorization', authHeader)
      .send({ rowIds: pastedOrder.rows.map((r) => r._id), pasteBatchId: 'old-batch' })
      .expect(200);

    await createReadyOrder('3296502', { serial: '000999' });

    // Verify /api/orders/sheet-rows exposes all 20 A-T columns and flags isNew on READY unpasted rows
    const sheetRes = await request(app)
      .get('/api/orders/sheet-rows')
      .set('Authorization', authHeader);
    expect(sheetRes.status).toBe(200);
    expect(sheetRes.body.rows).toHaveLength(4);
    expect(sheetRes.body.rows.filter((r) => r.isNew)).toHaveLength(2);

    // Download full master .xlsx directly
    const dlRes = await request(app)
      .get('/api/orders/export.xlsx')
      .set('Authorization', authHeader)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['x-appended-count']).toBe('2');

    const dlWb = new ExcelJS.Workbook();
    await dlWb.xlsx.load(dlRes.body);
    const dlSheet = dlWb.worksheets[0];
    expect(dlSheet.getRow(1).getCell(1).value).toBe('Dispatch Date ');
    expect(dlSheet.getRow(1).getCell(1).fill?.fgColor?.argb).toBe('FFFFFF00');
    // Old rows (2-3) unhighlighted; new READY rows (4-5) highlighted yellow
    expect(dlSheet.getRow(2).getCell(1).fill?.fgColor?.argb).toBeUndefined();
    expect(dlSheet.getRow(4).getCell(1).fill?.fgColor?.argb).toBe('FFFFF59D');
    expect(dlSheet.getRow(4).getCell(8).value).toBe('000999');
    expect(dlSheet.getRow(4).getCell(14).numFmt).toBe('@');

    // Upload an existing master .xlsx and append new READY rows with highlight + formula preservation
    const existingWb = new ExcelJS.Workbook();
    const s = existingWb.addWorksheet('Sheet1');
    s.addRow(AMIL_HEADERS);
    s.addRow([
      '2-Jan-26', 1, '2822431', '2822431', 'ARVIND DREAM HOMES LLP',
      'B2B009504', 'Cambium F 300', 'EBBL00WD48G8', 1, 'Sumit Thakur',
      'Vadoadara', 'Makarpura', 'Yuvrajsinh.Vala', '104320156880', 'LOC Ready ',
      '', '', '', { formula: 'VLOOKUP(D:D,[1]LOC!E$1:M$1048576,9,0)' }, 'FabHr',
    ]);
    const existingBuf = Buffer.from(await existingWb.xlsx.writeBuffer());

    const appendRes = await request(app)
      .post('/api/orders/append-excel')
      .set('Authorization', authHeader)
      .attach('file', existingBuf, 'amil.xlsx')
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(appendRes.status).toBe(200);
    expect(appendRes.headers['x-appended-count']).toBe('2');
    expect(appendRes.headers['x-start-row']).toBe('3');
    expect(appendRes.headers['x-end-row']).toBe('4');

    const appendedWb = new ExcelJS.Workbook();
    await appendedWb.xlsx.load(appendRes.body);
    const outSheet = appendedWb.worksheets[0];
    expect(outSheet.getRow(2).getCell(3).value).toBe('2822431');
    expect(outSheet.getRow(3).getCell(3).value).toBe('3296502');
    expect(outSheet.getRow(3).getCell(1).fill?.fgColor?.argb).toBe('FFFFF59D');
    expect(outSheet.getRow(3).getCell(19).formula).toBe('VLOOKUP(D:D,[1]LOC!E$1:M$1048576,9,0)');

    // XLSX-03: DRAFT orders are also exported & highlighted yellow when includeDrafts is enabled (default on export.xlsx)
    await request(app)
      .post('/api/orders/parse')
      .set('Authorization', authHeader)
      .send({ text: `3296503 DRAFT EXCEL TEST\n1-cam 200l\nCity: Adipur` })
      .expect(201);

    const withDraftsRes = await request(app)
      .get('/api/orders/export.xlsx?includeDrafts=true')
      .set('Authorization', authHeader)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(withDraftsRes.status).toBe(200);
    expect(withDraftsRes.headers['x-total-count']).toBe('5');
    expect(withDraftsRes.headers['x-appended-count']).toBe('3');
  });
});
