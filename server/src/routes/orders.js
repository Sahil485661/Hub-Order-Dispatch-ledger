import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { DispatchOrder, deriveOrderStatus } from '../models/DispatchOrder.js';
import { SerialHistory } from '../models/SerialHistory.js';
import { createParseRateLimiter } from '../middleware/rateLimit.js';
import { createDraftOrderFromMessage } from '../services/orderParserService.js';
import {
  buildExportPayload,
  buildMasterSheetRows,
  buildMasterWorkbookBuffer,
} from '../services/excelService.js';
import { formatExcelDispatchDate } from '../utils/dateUtils.js';
import {
  findAllSerialConflicts,
  isNonSerializedMarker,
  normalizeSerial,
  validateOrderForReady,
} from '../services/orderValidation.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

const EDITABLE_HEADER_FIELDS = [
  'raNo',
  'raNoSend',
  'customerName',
  'engineerName',
  'city',
  'district',
  'coordinator',
  'partner',
  'remarks',
  'consignmentNo',
  'i360Id',
  'feSiteVisit',
  'raFlag',
  'locReady',
  'dispatchDate',
];

export function createOrdersRouter({ parseLimiter = createParseRateLimiter() } = {}) {
  const router = Router();

  /**
   * POST /api/orders/parse
   * Parses raw Telegram text (rules-first, Gemini fallback), resolves master lookups,
   * expands unit-level rows (qty = 1), and saves a DRAFT DispatchOrder.
   */
  router.post('/parse', parseLimiter, async (req, res, next) => {
    try {
      const {
        text,
        dispatchDate,
        coordinator,
        partner,
        remarks,
        raNoSend,
        allowDuplicate,
      } = req.body || {};

      if (!text || !String(text).trim()) {
        return res.status(400).json({
          error: 'Request body must include a non-empty "text" field.',
        });
      }

      const { order, suggestions } = await createDraftOrderFromMessage(String(text), {
        dispatchDate,
        coordinator,
        partner,
        remarks,
        raNoSend,
        allowDuplicate: Boolean(allowDuplicate),
      });

      return res.status(201).json({
        order,
        suggestions,
        summary: {
          id: order._id,
          raNo: order.raNo,
          status: order.status,
          needsReview: order.needsReview,
          totalRows: order.rows.length,
          unmappedItems: order.rows.filter((r) => r.needsMapping).length,
          needsCityMapping: order.needsCityMapping,
          warnings: order.parserMeta?.warnings || [],
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  /**
   * GET /api/orders/export.tsv
   * Returns raw tab-separated A-T rows (no header row) for READY + unpasted units.
   */
  router.get('/export.tsv', async (req, res, next) => {
    try {
      const orders = await DispatchOrder.find({
        approved: true,
        'rows.pastedToExcel': false,
      })
        .sort({ createdAt: 1 })
        .lean();

      const raNoCMode = req.query.raNoCMode === 'first' ? 'first' : undefined;
      const payload = buildExportPayload(orders, { raNoCMode });

      res.setHeader('Content-Type', 'text/tab-separated-values; charset=utf-8');
      res.setHeader('X-Row-Count', String(payload.rowCount));
      return res.send(payload.tsv);
    } catch (err) {
      return next(err);
    }
  });

  /**
   * GET /api/orders/export-payload
   * Returns TSV, split A-R / T TSV, HTML table (Text-formatted Serial/Consignment), rowIds, and raNos.
   */
  router.get('/export-payload', async (req, res, next) => {
    try {
      const orders = await DispatchOrder.find({
        approved: true,
        'rows.pastedToExcel': false,
      })
        .sort({ createdAt: 1 })
        .lean();

      const raNoCMode = req.query.raNoCMode === 'first' ? 'first' : undefined;
      const payload = buildExportPayload(orders, { raNoCMode });
      return res.json(payload);
    } catch (err) {
      return next(err);
    }
  });

  /**
   * GET /api/orders/sheet-rows
   * Returns flat A-T rows matching amil.xlsx schema for the Master Sheet UI view.
   */
  router.get('/sheet-rows', async (req, res, next) => {
    try {
      const filter = {};
      if (req.query.status && req.query.status !== 'ALL') {
        filter.status = String(req.query.status).toUpperCase();
      }
      const orders = await DispatchOrder.find(filter)
        .sort({ createdAt: 1 })
        .limit(500)
        .lean();
      const rows = buildMasterSheetRows(orders);
      return res.json({ rows });
    } catch (err) {
      return next(err);
    }
  });

  /**
   * GET /api/orders/export.xlsx
   * Downloads a styled master .xlsx file matching amil.xlsx A-T columns,
   * highlighting newly appended/ready (and optional draft) rows in yellow.
   */
  router.get('/export.xlsx', async (req, res, next) => {
    try {
      const includePasted = req.query.includePasted !== 'false';
      const includeDrafts = req.query.includeDrafts !== 'false';
      const orders = await DispatchOrder.find(
        includeDrafts ? {} : { approved: true }
      )
        .sort({ createdAt: 1 })
        .lean();

      const result = await buildMasterWorkbookBuffer({
        orders,
        highlightNewRows: true,
        includePasted,
        includeDrafts,
      });

      const fileTag = formatExcelDispatchDate(new Date());
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="amil_master_${fileTag}.xlsx"`
      );
      res.setHeader('X-Appended-Count', String(result.appendedCount));
      res.setHeader('X-Total-Count', String(result.totalRowsWritten));
      res.setHeader('X-Row-Ids', result.appendedRowIds.join(','));
      res.setHeader(
        'Access-Control-Expose-Headers',
        'X-Appended-Count, X-Total-Count, X-Row-Ids, Content-Disposition'
      );
      return res.send(result.buffer);
    } catch (err) {
      return next(err);
    }
  });

  /**
   * POST /api/orders/append-excel
   * Uploads an existing amil.xlsx master file, appends unpasted READY (or Draft if includeDrafts=true)
   * rows at the bottom with yellow highlight, and returns the updated .xlsx download.
   */
  router.post('/append-excel', upload.single('file'), async (req, res, next) => {
    try {
      if (!req.file || !req.file.buffer) {
        return res.status(400).json({ error: 'Please upload your master .xlsx file in field "file".' });
      }

      const includeDrafts = req.query.includeDrafts === 'true';
      const orders = await DispatchOrder.find(
        includeDrafts
          ? { 'rows.pastedToExcel': false }
          : { approved: true, 'rows.pastedToExcel': false }
      )
        .sort({ createdAt: 1 })
        .lean();

      const result = await buildMasterWorkbookBuffer({
        orders,
        existingBuffer: req.file.buffer,
        highlightNewRows: true,
        includeDrafts,
      });

      if (result.appendedCount === 0) {
        return res.status(400).json({
          error: 'No unpasted rows available to append.',
        });
      }

      const fileTag = formatExcelDispatchDate(new Date());
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="amil_updated_${fileTag}.xlsx"`
      );
      res.setHeader('X-Appended-Count', String(result.appendedCount));
      res.setHeader('X-Start-Row', String(result.startRowNumber));
      res.setHeader('X-End-Row', String(result.endRowNumber));
      res.setHeader('X-Row-Ids', result.appendedRowIds.join(','));
      res.setHeader(
        'Access-Control-Expose-Headers',
        'X-Appended-Count, X-Start-Row, X-End-Row, X-Row-Ids, Content-Disposition'
      );
      return res.send(result.buffer);
    } catch (err) {
      return next(err);
    }
  });

  /**
   * GET /api/orders/last-pasted
   * Returns the latest pasted batch (pasteBatchId, pastedAt, raNos, rowCount).
   */
  router.get('/last-pasted', async (_req, res, next) => {
    try {
      const orders = await DispatchOrder.find({
        'rows.pastedToExcel': true,
      }).lean();

      let latestBatch = null;
      for (const order of orders) {
        for (const row of order.rows || []) {
          if (!row.pastedToExcel || !row.pasteBatchId) continue;
          const ts = row.pastedAt ? new Date(row.pastedAt).getTime() : 0;
          if (!latestBatch || ts > latestBatch.ts) {
            latestBatch = {
              pasteBatchId: row.pasteBatchId,
              pastedAt: row.pastedAt,
              ts,
            };
          }
        }
      }

      if (!latestBatch) {
        return res.json({ lastBatch: null });
      }

      const raNos = new Set();
      let rowCount = 0;
      for (const order of orders) {
        for (const row of order.rows || []) {
          if (row.pastedToExcel && row.pasteBatchId === latestBatch.pasteBatchId) {
            rowCount += 1;
            if (order.raNo) raNos.add(order.raNo);
          }
        }
      }

      return res.json({
        lastBatch: {
          pasteBatchId: latestBatch.pasteBatchId,
          pastedAt: latestBatch.pastedAt,
          raNos: Array.from(raNos),
          rowCount,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  /**
   * POST /api/orders/paste-confirm
   * Idempotently marks READY unpasted rows as pastedToExcel = true under a pasteBatchId.
   */
  router.post('/paste-confirm', async (req, res, next) => {
    try {
      const { rowIds, pasteBatchId: requestedBatchId } = req.body || {};
      const pasteBatchId =
        String(requestedBatchId || '').trim() || crypto.randomUUID();
      const targetRowIdSet =
        Array.isArray(rowIds) && rowIds.length > 0
          ? new Set(rowIds.map((id) => String(id)))
          : null;

      // Idempotency check if same pasteBatchId was already confirmed (HND-02)
      const alreadyConfirmedOrders = await DispatchOrder.find({
        'rows.pasteBatchId': pasteBatchId,
      });
      if (alreadyConfirmedOrders.length > 0) {
        let alreadyMarked = 0;
        for (const o of alreadyConfirmedOrders) {
          for (const r of o.rows) {
            if (r.pasteBatchId === pasteBatchId && r.pastedToExcel) {
              alreadyMarked += 1;
            }
          }
        }
        return res.json({
          ok: true,
          pasteBatchId,
          markedCount: alreadyMarked,
          alreadyConfirmed: true,
        });
      }

      const orders = await DispatchOrder.find({
        approved: true,
        'rows.pastedToExcel': false,
      });

      const now = new Date();
      let markedCount = 0;
      const historyOps = [];

      for (const order of orders) {
        let modified = false;
        for (const row of order.rows) {
          if (row.pastedToExcel) continue;
          if (targetRowIdSet && !targetRowIdSet.has(String(row._id))) continue;

          row.pastedToExcel = true;
          row.pastedAt = now;
          row.pasteBatchId = pasteBatchId;
          markedCount += 1;
          modified = true;

          const serial = normalizeSerial(row.serialNo);
          if (serial && !isNonSerializedMarker(serial) && order.raNo) {
            historyOps.push({
              updateOne: {
                filter: {
                  raNo: order.raNo,
                  serialNoUpper: serial.toUpperCase(),
                },
                update: {
                  $set: {
                    serialNo: serial,
                    itemCode: row.itemCode || '',
                    itemDescription: row.itemDescription || '',
                    source: 'app',
                    importedAt: now,
                  },
                },
                upsert: true,
              },
            });
          }
        }

        if (modified) {
          order.status = deriveOrderStatus(order);
          await order.save();
        }
      }

      if (historyOps.length > 0) {
        await SerialHistory.bulkWrite(historyOps);
      }

      return res.json({
        ok: true,
        pasteBatchId,
        markedCount,
        alreadyConfirmed: false,
      });
    } catch (err) {
      return next(err);
    }
  });

  /**
   * POST /api/orders/undo-paste
   * Reverts ONLY the most recent pasteBatchId back to READY (pastedToExcel = false).
   */
  router.post('/undo-paste', async (_req, res, next) => {
    try {
      const orders = await DispatchOrder.find({
        'rows.pastedToExcel': true,
      });

      let latestBatchId = '';
      let latestTs = -1;

      for (const order of orders) {
        for (const row of order.rows) {
          if (!row.pastedToExcel || !row.pasteBatchId) continue;
          const ts = row.pastedAt ? new Date(row.pastedAt).getTime() : 0;
          if (ts >= latestTs) {
            latestTs = ts;
            latestBatchId = row.pasteBatchId;
          }
        }
      }

      if (!latestBatchId) {
        return res.status(400).json({ error: 'No pasted batch available to undo.' });
      }

      let revertedCount = 0;
      const raNos = new Set();

      for (const order of orders) {
        let modified = false;
        for (const row of order.rows) {
          if (row.pastedToExcel && row.pasteBatchId === latestBatchId) {
            row.pastedToExcel = false;
            row.pastedAt = null;
            row.pasteBatchId = '';
            revertedCount += 1;
            modified = true;
            if (order.raNo) raNos.add(order.raNo);
          }
        }
        if (modified) {
          order.status = deriveOrderStatus(order);
          await order.save();
        }
      }

      return res.json({
        ok: true,
        revertedBatchId: latestBatchId,
        revertedCount,
        raNos: Array.from(raNos),
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/', async (req, res, next) => {
    try {
      const filter = {};
      if (req.query.status && req.query.status !== 'ALL') {
        filter.status = String(req.query.status).toUpperCase();
      }
      const orders = await DispatchOrder.find(filter)
        .sort({ createdAt: -1 })
        .limit(200)
        .lean();
      return res.json({ orders });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const order = await DispatchOrder.findById(req.params.id).lean();
      if (!order) {
        return res.status(404).json({ error: 'Order not found' });
      }
      return res.json({ order });
    } catch (err) {
      return next(err);
    }
  });

  /**
   * PATCH /api/orders/:id
   * Saves inline edits to order header fields and/or unit rows.
   * Allowed on PASTED orders with an explicit warning (STA-02).
   */
  router.patch('/:id', async (req, res, next) => {
    try {
      const order = await DispatchOrder.findById(req.params.id);
      if (!order) {
        return res.status(404).json({ error: 'Order not found' });
      }

      const wasPasted = order.status === 'PASTED';
      const payload = req.body || {};

      for (const field of EDITABLE_HEADER_FIELDS) {
        if (payload[field] !== undefined) {
          if (field === 'dispatchDate') {
            order.dispatchDate = payload.dispatchDate
              ? new Date(payload.dispatchDate)
              : order.dispatchDate;
          } else {
            order[field] =
              field === 'remarks'
                ? String(payload[field])
                : String(payload[field] ?? '').trim();
          }
        }
      }

      if (order.raNo) {
        order.raNoSend = order.raNo;
      }
      order.needsCityMapping = !String(order.district || '').trim();

      if (Array.isArray(payload.rows)) {
        const existingById = new Map(
          order.rows.map((r) => [String(r._id), r])
        );
        const totalUnits = payload.rows.length;

        order.rows = payload.rows.map((row) => {
          const prev = row._id ? existingById.get(String(row._id)) : null;
          const itemCode = String(row.itemCode || '').trim().toUpperCase();
          const itemDescription = String(row.itemDescription || '').trim();
          return {
            ...(row._id ? { _id: row._id } : {}),
            itemCode,
            itemDescription,
            rawItemText: String(row.rawItemText || itemDescription).trim(),
            serialNo: String(row.serialNo ?? '').trim(),
            qty: 1,
            count: totalUnits,
            needsMapping: !itemCode,
            isNonSerialized:
              row.isNonSerialized !== undefined
                ? Boolean(row.isNonSerialized)
                : Boolean(prev?.isNonSerialized) ||
                  isNonSerializedMarker(row.serialNo),
            pastedToExcel:
              row.pastedToExcel !== undefined
                ? Boolean(row.pastedToExcel)
                : Boolean(prev?.pastedToExcel),
            pastedAt: prev?.pastedAt || row.pastedAt || null,
            pasteBatchId: prev?.pasteBatchId || row.pasteBatchId || '',
            remarks:
              row.remarks !== undefined ? String(row.remarks) : order.remarks,
          };
        });
      }

      if (payload.status === 'READY') {
        const conflictingSerials = await findAllSerialConflicts(
          order._id,
          order.raNo,
          order.rows
        );
        const validation = validateOrderForReady(order, { conflictingSerials });
        if (!validation.valid) {
          return res.status(400).json({
            error: validation.errors[0],
            validationErrors: validation.errors,
          });
        }
        order.approved = true;
      } else if (payload.status === 'DRAFT') {
        order.approved = false;
      }

      order.status = deriveOrderStatus(order);
      await order.save();

      const warning = wasPasted
        ? 'Warning: this order was already pasted to Excel. Master Excel still holds the previous values until manually updated.'
        : null;

      return res.json({ order, warning });
    } catch (err) {
      return next(err);
    }
  });

  /**
   * POST /api/orders/:id/ready
   * Validates mappings, required serials/NA, and duplicate serials (orders + SerialHistory).
   */
  router.post('/:id/ready', async (req, res, next) => {
    try {
      const order = await DispatchOrder.findById(req.params.id);
      if (!order) {
        return res.status(404).json({ error: 'Order not found' });
      }

      const conflictingSerials = await findAllSerialConflicts(
        order._id,
        order.raNo,
        order.rows
      );
      const validation = validateOrderForReady(order, { conflictingSerials });
      if (!validation.valid) {
        return res.status(400).json({
          error: validation.errors[0],
          validationErrors: validation.errors,
          conflictingSerials,
        });
      }

      order.approved = true;
      order.needsReview = false;
      order.status = deriveOrderStatus(order);
      await order.save();
      return res.json({ order });
    } catch (err) {
      return next(err);
    }
  });

  /**
   * POST /api/orders/:id/draft
   * Reopens a READY order back to DRAFT for editing.
   */
  router.post('/:id/draft', async (req, res, next) => {
    try {
      const order = await DispatchOrder.findById(req.params.id);
      if (!order) {
        return res.status(404).json({ error: 'Order not found' });
      }
      if (order.status === 'PASTED') {
        return res.status(400).json({
          error: 'Order is already PASTED. Use Undo Last Paste to move rows back to Ready.',
        });
      }

      order.approved = false;
      order.status = 'DRAFT';
      await order.save();
      return res.json({ order });
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/:id', async (req, res, next) => {
    try {
      const order = await DispatchOrder.findById(req.params.id);
      if (!order) {
        return res.status(404).json({ error: 'Order not found' });
      }
      if (order.status === 'PASTED') {
        return res.status(400).json({ error: 'Pasted orders cannot be deleted.' });
      }
      await DispatchOrder.deleteOne({ _id: order._id });
      return res.json({ deleted: true, id: order._id });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

export default createOrdersRouter();
