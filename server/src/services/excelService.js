import ExcelJS from 'exceljs';
import { config } from '../config/env.js';
import { SerialHistory } from '../models/SerialHistory.js';
import { formatExcelDispatchDate } from '../utils/dateUtils.js';
import { isNonSerializedMarker, normalizeSerial } from './orderValidation.js';

export const AMIL_HEADERS = [
  'Dispatch Date ',
  'COUN',
  'RA NO.1',
  'RA NO. Send',
  'Customer Name',
  'Item Code',
  'Item Description',
  'Serial NO.',
  'QTY',
  'Engineer Name',
  'District',
  'Co.Add /CITY',
  'Coordinator',
  'Consignment No.',
  'Remarks if Any',
  'i360 ID FE ADD MAR.',
  'FE SITE VISIT',
  'RA',
  'LOC Ready',
  'Partner',
];

const HEADER_FILLS = {
  1: 'FFFFFF00', // A: Dispatch Date
  2: 'FFFFFF00', // B: COUN
  3: 'FF92D050', // C: RA NO.1
  4: 'FF92D050', // D: RA NO. Send
  5: 'FF92D050', // E: Customer Name
  6: 'FF92D050', // F: Item Code
  7: 'FF92D050', // G: Item Description
  8: 'FF92D050', // H: Serial NO.
  9: 'FF92D050', // I: QTY
  10: 'FFFFD966', // J: Engineer Name
  11: 'FFFFD966', // K: District
  12: 'FFFFD966', // L: Co.Add /CITY
  13: 'FFFFD966', // M: Coordinator
  14: 'FFFFD966', // N: Consignment No.
  15: 'FFFFD966', // O: Remarks if Any
  16: 'FF00B0F0', // P: i360 ID FE ADD MAR.
  17: 'FF00B0F0', // Q: FE SITE VISIT
  18: 'FF00B0F0', // R: RA
  19: 'FF00B0F0', // S: LOC Ready
  20: 'FFA6C9EC', // T: Partner
};

const NEW_ROW_HIGHLIGHT_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFFF59D' },
};

const THIN_BORDER = {
  top: { style: 'thin', color: { argb: 'FFD0D7DE' } },
  left: { style: 'thin', color: { argb: 'FFD0D7DE' } },
  bottom: { style: 'thin', color: { argb: 'FFD0D7DE' } },
  right: { style: 'thin', color: { argb: 'FFD0D7DE' } },
};

/**
 * Strips tabs and newlines so TSV columns never shift (preserves intentional spaces like "LOC Ready ").
 */
export function sanitizeTsvCell(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[\t\r\n]+/g, ' ');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Builds A-T matrix, plain TSV, split A-R / T TSVs, HTML table (Excel Text format for H & N),
 * and metadata for READY orders with unpasted rows (pastedToExcel === false).
 */
export function buildExportPayload(
  orders = [],
  { raNoCMode = config.defaults.raNoCMode } = {}
) {
  const matrix = [];
  const rowIds = [];
  const raNos = new Set();

  for (const order of orders) {
    if (!order.approved && order.status !== 'READY') continue;
    const allRows = Array.isArray(order.rows) ? order.rows : [];
    const coun = allRows.length;
    const raNo = sanitizeTsvCell(order.raNo || '');
    const dispatchDateStr = formatExcelDispatchDate(order.dispatchDate);

    let firstRowInOrderEmitted = false;

    for (const row of allRows) {
      if (row.pastedToExcel) continue;

      const colC =
        raNoCMode === 'first' && firstRowInOrderEmitted ? '' : raNo;
      firstRowInOrderEmitted = true;

      const cells = [
        dispatchDateStr, // A: Dispatch Date (DD-MMM-YY IST)
        String(coun), // B: COUN
        colC, // C: RA NO.1
        raNo, // D: RA NO. Send
        sanitizeTsvCell(order.customerName), // E: Customer Name
        sanitizeTsvCell(row.itemCode), // F: Item Code
        sanitizeTsvCell(row.itemDescription), // G: Item Description
        sanitizeTsvCell(row.serialNo), // H: Serial NO. (string)
        '1', // I: QTY
        sanitizeTsvCell(order.engineerName), // J: Engineer Name
        sanitizeTsvCell(order.district), // K: District
        sanitizeTsvCell(order.city), // L: Co.Add /CITY
        sanitizeTsvCell(order.coordinator), // M: Coordinator
        sanitizeTsvCell(order.consignmentNo), // N: Consignment No. (string)
        sanitizeTsvCell(
          row.remarks !== undefined && row.remarks !== ''
            ? row.remarks
            : order.remarks ?? config.defaults.remarks
        ), // O: Remarks if Any
        '', // P: i360 ID FE ADD MAR.
        '', // Q: FE SITE VISIT
        '', // R: RA
        '', // S: LOC Ready (formula column left empty)
        sanitizeTsvCell(order.partner || config.defaults.partner), // T: Partner
      ];

      matrix.push(cells);
      if (row._id) rowIds.push(String(row._id));
      if (raNo) raNos.add(raNo);
    }
  }

  const tsv = matrix.map((cells) => cells.join('\t')).join('\n');
  const tsvAR = matrix.map((cells) => cells.slice(0, 18).join('\t')).join('\n');
  const tsvT = matrix.map((cells) => cells[19]).join('\n');

  // HTML clipboard payload preserves Text number format on Serial NO. (index 7) & Consignment No. (index 13)
  const textColIndices = new Set([7, 13]);
  const htmlRows = matrix
    .map((cells) => {
      const tds = cells
        .map((val, idx) => {
          const style = textColIndices.has(idx)
            ? ` style="mso-number-format:'\\@';"`
            : '';
          return `<td${style}>${escapeHtml(val)}</td>`;
        })
        .join('');
      return `<tr>${tds}</tr>`;
    })
    .join('');

  const html = matrix.length > 0 ? `<table><tbody>${htmlRows}</tbody></table>` : '';

  return {
    tsv,
    tsvAR,
    tsvT,
    html,
    matrix,
    rowIds,
    raNos: Array.from(raNos),
    rowCount: matrix.length,
  };
}

function readCellAsString(cell) {
  if (!cell) return '';
  const val = cell.value;
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if (Array.isArray(val.richText)) {
      return val.richText.map((part) => part.text || '').join('').trim();
    }
    if (val.result !== undefined && val.result !== null) {
      return String(val.result).trim();
    }
    if (val.text !== undefined) {
      return String(val.text).trim();
    }
  }
  return String(val).trim();
}

function normalizeHeader(h) {
  return String(h || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function validateAmilHeaders(headerRow) {
  const headers = [];
  for (let col = 1; col <= 20; col += 1) {
    headers.push(normalizeHeader(readCellAsString(headerRow.getCell(col))));
  }

  const hasRa =
    headers[2].includes('ra no') || headers[3].includes('ra no');
  const hasItemCode = headers[5] === 'item code';
  const hasItemDesc = headers[6] === 'item description';
  const hasSerial = headers[7].startsWith('serial');

  if (!hasRa || !hasItemCode || !hasItemDesc || !hasSerial) {
    const err = new Error(
      'Invalid Excel headers: expected amil.xlsx columns A-T (RA NO.1 / RA NO. Send in C/D, Item Code in F, Item Description in G, Serial NO. in H).'
    );
    err.status = 400;
    throw err;
  }
}

/**
 * Read-only parser + idempotent upserter for amil.xlsx serial history import.
 * Never modifies the uploaded file.
 */
export async function importHistoryFromWorkbookBuffer(
  buffer,
  { SerialHistoryModel = SerialHistory } = {}
) {
  if (!buffer || buffer.length === 0) {
    const err = new Error('Uploaded file is empty.');
    err.status = 400;
    throw err;
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    const err = new Error('Invalid .xlsx file: unable to parse workbook.');
    err.status = 400;
    throw err;
  }

  const sheet = workbook.worksheets[0];
  if (!sheet || sheet.rowCount < 1) {
    const err = new Error('Workbook contains no worksheets or rows.');
    err.status = 400;
    throw err;
  }

  validateAmilHeaders(sheet.getRow(1));

  let totalRowsScanned = 0;
  let skippedNA = 0;
  let skippedMissingRa = 0;
  const dedupedEntries = new Map();

  for (let r = 2; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    const raSend = readCellAsString(row.getCell(4)); // D: RA NO. Send
    const ra1 = readCellAsString(row.getCell(3)); // C: RA NO.1
    const raNo = raSend || ra1;
    const itemCode = readCellAsString(row.getCell(6)).toUpperCase(); // F
    const itemDescription = readCellAsString(row.getCell(7)); // G
    const serialNo = normalizeSerial(readCellAsString(row.getCell(8))); // H

    // Skip completely blank trailing rows
    if (!raNo && !itemCode && !itemDescription && !serialNo) {
      continue;
    }
    totalRowsScanned += 1;

    if (!serialNo || isNonSerializedMarker(serialNo)) {
      skippedNA += 1;
      continue;
    }

    if (!raNo) {
      skippedMissingRa += 1;
      continue;
    }

    const serialNoUpper = serialNo.toUpperCase();
    const key = `${raNo}::${serialNoUpper}`;
    dedupedEntries.set(key, {
      raNo,
      serialNo,
      serialNoUpper,
      itemCode,
      itemDescription,
    });
  }

  const entries = Array.from(dedupedEntries.values());
  if (entries.length === 0) {
    return {
      totalRowsScanned,
      serialsFound: 0,
      inserted: 0,
      alreadyKnown: 0,
      skippedNA,
      skippedMissingRa,
      conflicts: [],
    };
  }

  const serialUpperList = Array.from(new Set(entries.map((e) => e.serialNoUpper)));
  const existingDocs = await SerialHistoryModel.find({
    serialNoUpper: { $in: serialUpperList },
  }).lean();

  const existingPairKeys = new Set(
    existingDocs.map((d) => `${d.raNo}::${d.serialNoUpper}`)
  );
  const existingBySerial = new Map();
  for (const doc of existingDocs) {
    if (!existingBySerial.has(doc.serialNoUpper)) {
      existingBySerial.set(doc.serialNoUpper, []);
    }
    existingBySerial.get(doc.serialNoUpper).push(doc.raNo);
  }

  let inserted = 0;
  let alreadyKnown = 0;
  const conflicts = [];
  const now = new Date();

  const ops = entries.map((entry) => {
    const pairKey = `${entry.raNo}::${entry.serialNoUpper}`;
    if (existingPairKeys.has(pairKey)) {
      alreadyKnown += 1;
    } else {
      inserted += 1;
    }

    const otherRas = (existingBySerial.get(entry.serialNoUpper) || []).filter(
      (r) => r !== entry.raNo
    );
    if (otherRas.length > 0) {
      conflicts.push({
        serialNo: entry.serialNo,
        importedRaNo: entry.raNo,
        existingRaNos: otherRas,
      });
    }

    return {
      updateOne: {
        filter: { raNo: entry.raNo, serialNoUpper: entry.serialNoUpper },
        update: {
          $set: {
            serialNo: entry.serialNo,
            itemCode: entry.itemCode,
            itemDescription: entry.itemDescription,
            source: 'excel-import',
            importedAt: now,
          },
        },
        upsert: true,
      },
    };
  });

  await SerialHistoryModel.bulkWrite(ops);

  return {
    totalRowsScanned,
    serialsFound: entries.length,
    inserted,
    alreadyKnown,
    skippedNA,
    skippedMissingRa,
    conflicts,
  };
}

/**
 * Flat A-T representation of order rows for the Master Excel Sheet UI preview.
 * Marks READY + unpasted rows with isNew = true so the UI highlights them.
 */
export function buildMasterSheetRows(orders = []) {
  const result = [];
  for (const order of orders) {
    const allRows = Array.isArray(order.rows) ? order.rows : [];
    const coun = allRows.length;
    const raNo = order.raNo || '';
    const dispatchDateFormatted = formatExcelDispatchDate(order.dispatchDate);

    for (const row of allRows) {
      const isNew =
        (order.status === 'READY' || Boolean(order.approved)) &&
        !row.pastedToExcel;
      result.push({
        orderId: String(order._id),
        rowId: String(row._id),
        orderStatus: order.status,
        pastedToExcel: Boolean(row.pastedToExcel),
        isNew,
        dispatchDate: dispatchDateFormatted, // A
        rawDispatchDate: order.dispatchDate,
        coun, // B
        raNo1: raNo, // C
        raNoSend: order.raNoSend || raNo, // D
        customerName: order.customerName || '', // E
        itemCode: row.itemCode || '', // F
        itemDescription: row.itemDescription || '', // G
        serialNo: row.serialNo || '', // H
        qty: 1, // I
        engineerName: order.engineerName || '', // J
        district: order.district || '', // K
        city: order.city || '', // L
        coordinator: order.coordinator || config.defaults.coordinator, // M
        consignmentNo: order.consignmentNo || '', // N
        remarks:
          row.remarks !== undefined && row.remarks !== ''
            ? row.remarks
            : order.remarks ?? config.defaults.remarks, // O
        i360Id: order.i360Id || '', // P
        feSiteVisit: order.feSiteVisit || '', // Q
        raFlag: order.raFlag || '', // R
        locReady: order.locReady || '', // S
        partner: order.partner || config.defaults.partner, // T
      });
    }
  }
  return result;
}

function applyAmilHeaderRow(sheet) {
  const headerRow = sheet.getRow(1);
  AMIL_HEADERS.forEach((title, idx) => {
    const col = idx + 1;
    const cell = headerRow.getCell(col);
    cell.value = title;
    cell.font = { bold: true, size: 10, color: { argb: 'FF000000' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: HEADER_FILLS[col] || 'FFE2E8F0' },
    };
    cell.border = THIN_BORDER;
  });
  headerRow.height = 24;
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  const widths = [14, 7, 12, 12, 34, 13, 24, 20, 6, 18, 14, 15, 18, 16, 14, 18, 14, 10, 14, 10];
  widths.forEach((w, idx) => {
    sheet.getColumn(idx + 1).width = w;
  });
}

function toISTExcelDateValue(dateVal) {
  const str = formatExcelDispatchDate(dateVal); // "DD-MMM-YY"
  const [dd, mmm, yy] = str.split('-');
  const months = {
    Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
    Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
  };
  return new Date(Date.UTC(2000 + Number(yy), months[mmm] ?? 0, Number(dd)));
}

function writeAmilDataRow(sheet, rowIndex, entry, { highlight = false, sFormula = null } = {}) {
  const row = sheet.getRow(rowIndex);
  const values = [
    toISTExcelDateValue(entry.rawDispatchDate), // A
    Number(entry.coun), // B
    entry.raNo1, // C
    entry.raNoSend, // D
    entry.customerName, // E
    entry.itemCode, // F
    entry.itemDescription, // G
    String(entry.serialNo ?? ''), // H
    1, // I
    entry.engineerName, // J
    entry.district, // K
    entry.city, // L
    entry.coordinator, // M
    String(entry.consignmentNo ?? ''), // N
    entry.remarks, // O
    entry.i360Id, // P
    entry.feSiteVisit, // Q
    entry.raFlag, // R
    sFormula ? { formula: sFormula } : entry.locReady || null, // S
    entry.partner, // T
  ];

  values.forEach((val, idx) => {
    const col = idx + 1;
    const cell = row.getCell(col);
    cell.value = val;
    cell.border = THIN_BORDER;

    if (col === 1) {
      cell.numFmt = 'd-mmm-yy';
    } else if (col === 3 || col === 4 || col === 8 || col === 14) {
      // Force Text format on RA, Serial NO., and Consignment No. (prevents #FMT / 1.04E+11)
      cell.numFmt = '@';
    }

    if (highlight) {
      cell.fill = NEW_ROW_HIGHLIGHT_FILL;
      cell.font = { bold: col === 3 || col === 8, size: 10 };
    }
  });

  return row;
}

/**
 * Generates a styled amil.xlsx workbook buffer OR appends new READY rows
 * to an uploaded master .xlsx workbook while highlighting newly appended rows.
 */
export async function buildMasterWorkbookBuffer({
  orders = [],
  existingBuffer = null,
  highlightNewRows = true,
  includePasted = true,
  includeDrafts = false,
} = {}) {
  const workbook = new ExcelJS.Workbook();
  let sheet;
  let nextRowIndex = 2;
  let existingSFormula = null;

  if (existingBuffer) {
    try {
      await workbook.xlsx.load(existingBuffer);
    } catch {
      const err = new Error('Invalid .xlsx master file: unable to parse workbook.');
      err.status = 400;
      throw err;
    }
    sheet = workbook.worksheets[0];
    if (!sheet || sheet.rowCount < 1) {
      const err = new Error('Uploaded master workbook has no worksheets or headers.');
      err.status = 400;
      throw err;
    }
    validateAmilHeaders(sheet.getRow(1));

    // Find true last non-empty row and inspect Column S formula if present
    let lastNonEmpty = 1;
    for (let r = 2; r <= sheet.rowCount; r += 1) {
      const row = sheet.getRow(r);
      let hasData = false;
      for (let c = 1; c <= 20; c += 1) {
        const v = row.getCell(c).value;
        if (v !== null && v !== undefined && String(v).trim() !== '') {
          hasData = true;
          if (c === 19 && typeof v === 'object' && v.formula && !existingSFormula) {
            existingSFormula = v.formula;
          }
        }
      }
      if (hasData) lastNonEmpty = r;
    }
    nextRowIndex = lastNonEmpty + 1;
  } else {
    sheet = workbook.addWorksheet('Sheet1');
    applyAmilHeaderRow(sheet);
  }

  const allSheetRows = buildMasterSheetRows(orders);
  const isPendingRow = (r) =>
    r.isNew || (includeDrafts && r.orderStatus === 'DRAFT' && !r.pastedToExcel);

  const rowsToWrite = existingBuffer
    ? allSheetRows.filter((r) => isPendingRow(r))
    : allSheetRows.filter((r) =>
        includePasted
          ? r.orderStatus === 'PASTED' || isPendingRow(r)
          : isPendingRow(r)
      );

  // Order existing PASTED rows first, then NEW/pending rows at the bottom when generating fresh workbook
  if (!existingBuffer) {
    rowsToWrite.sort((a, b) => Number(isPendingRow(a)) - Number(isPendingRow(b)));
  }

  const startRowNumber = nextRowIndex;
  const appendedRowIds = [];
  const raNos = new Set();

  for (const entry of rowsToWrite) {
    const isNewRow = isPendingRow(entry);
    writeAmilDataRow(sheet, nextRowIndex, entry, {
      highlight: highlightNewRows && isNewRow,
      sFormula: existingSFormula,
    });
    if (isNewRow) {
      appendedRowIds.push(entry.rowId);
      if (entry.raNoSend) raNos.add(entry.raNoSend);
    }
    nextRowIndex += 1;
  }

  const endRowNumber = rowsToWrite.length > 0 ? nextRowIndex - 1 : startRowNumber - 1;
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

  return {
    buffer,
    appendedRowIds,
    appendedCount: appendedRowIds.length,
    totalRowsWritten: rowsToWrite.length,
    startRowNumber,
    endRowNumber,
    raNos: Array.from(raNos),
  };
}
