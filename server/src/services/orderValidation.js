import { DispatchOrder } from '../models/DispatchOrder.js';
import { SerialHistory } from '../models/SerialHistory.js';

export function normalizeSerial(value) {
  return String(value ?? '').trim();
}

export function isNonSerializedMarker(value) {
  return normalizeSerial(value).toUpperCase() === 'NA';
}

/**
 * Finds duplicate non-empty, non-"NA" serial numbers within an array of rows.
 * Returns { duplicates: Map<string, number[]>, duplicateValues: string[] }.
 */
export function findDuplicateSerials(rows = []) {
  const seen = new Map();

  rows.forEach((row, index) => {
    const raw = normalizeSerial(row.serialNo);
    if (!raw || isNonSerializedMarker(raw)) return;
    const key = raw.toUpperCase();
    if (!seen.has(key)) {
      seen.set(key, []);
    }
    seen.get(key).push(index);
  });

  const duplicates = new Map();
  const duplicateValues = [];
  for (const [key, indices] of seen.entries()) {
    if (indices.length > 1) {
      duplicates.set(key, indices);
      duplicateValues.push(key);
    }
  }

  return { duplicates, duplicateValues };
}

/**
 * Checks non-empty, non-"NA" serials against:
 * 1) Other orders in DispatchOrder
 * 2) SerialHistory (imported Excel history & past app exports), flagging ONLY when raNo differs.
 */
export async function findAllSerialConflicts(orderId, orderRaNo, rows = []) {
  const candidateSerials = Array.from(
    new Set(
      rows
        .map((r) => normalizeSerial(r.serialNo))
        .filter((s) => s && !isNonSerializedMarker(s))
    )
  );
  if (candidateSerials.length === 0) return [];

  const normalizedOrderRaNo = String(orderRaNo || '').trim();
  const candidateUpperSet = new Set(candidateSerials.map((s) => s.toUpperCase()));
  const candidateUpperList = Array.from(candidateUpperSet);

  const [otherOrders, historyMatches] = await Promise.all([
    DispatchOrder.find(
      orderId ? { _id: { $ne: orderId } } : {},
      { raNo: 1, 'rows.serialNo': 1 }
    ).lean(),
    SerialHistory.find({
      serialNoUpper: { $in: candidateUpperList },
    }).lean(),
  ]);

  const conflicts = [];
  const seenConflictKeys = new Set();

  for (const other of otherOrders) {
    for (const r of other.rows || []) {
      const s = normalizeSerial(r.serialNo);
      if (s && !isNonSerializedMarker(s) && candidateUpperSet.has(s.toUpperCase())) {
        const key = `order:${s.toUpperCase()}:${other.raNo}`;
        if (!seenConflictKeys.has(key)) {
          seenConflictKeys.add(key);
          conflicts.push({
            serialNo: s,
            raNo: other.raNo || '(draft)',
            orderId: other._id,
            source: 'order',
          });
        }
      }
    }
  }

  for (const h of historyMatches) {
    // Same (raNo, serialNo) in SerialHistory is the SAME row -> never self-conflict (SER-04)
    if (normalizedOrderRaNo && String(h.raNo || '').trim() === normalizedOrderRaNo) {
      continue;
    }
    const key = `history:${h.serialNoUpper}:${h.raNo}`;
    if (!seenConflictKeys.has(key)) {
      seenConflictKeys.add(key);
      conflicts.push({
        serialNo: h.serialNo,
        raNo: h.raNo,
        source: 'history',
      });
    }
  }

  return conflicts;
}

/**
 * Validates that a DispatchOrder is complete and clean before transitioning to READY.
 */
export function validateOrderForReady(order, { conflictingSerials = [] } = {}) {
  const errors = [];

  if (!String(order.raNo || '').trim()) {
    errors.push('RA NO. is required.');
  }
  if (!String(order.customerName || '').trim()) {
    errors.push('Customer Name is required.');
  }
  if (!String(order.city || '').trim()) {
    errors.push('City (Co.Add / CITY) is required.');
  }
  if (!String(order.district || '').trim() || order.needsCityMapping) {
    errors.push('District must be mapped before marking Ready.');
  }

  const rows = Array.isArray(order.rows) ? order.rows : [];
  if (rows.length === 0) {
    errors.push('Order must contain at least one unit row.');
  }

  rows.forEach((row, idx) => {
    const unitNum = idx + 1;
    if (!String(row.itemCode || '').trim() || row.needsMapping) {
      errors.push(
        `Unit #${unitNum} ("${row.itemDescription || row.rawItemText || 'Unknown'}") is missing a mapped Item Code.`
      );
    }
    if (!normalizeSerial(row.serialNo)) {
      errors.push(
        `Unit #${unitNum} ("${row.itemDescription || 'Item'}") is missing Serial NO. (enter serial or click NA).`
      );
    }
  });

  const { duplicateValues } = findDuplicateSerials(rows);
  if (duplicateValues.length > 0) {
    errors.push(`Duplicate Serial NO. within order: ${duplicateValues.join(', ')}`);
  }

  if (conflictingSerials.length > 0) {
    const summary = conflictingSerials
      .map((c) => `${c.serialNo} (RA ${c.raNo}${c.source === 'history' ? ' in Excel history' : ''})`)
      .join(', ');
    errors.push(`Serial NO. already used: ${summary}`);
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
