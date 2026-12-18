const IST_OFFSET_MS = 330 * 60 * 1000;

export function normalizeSerial(value) {
  return String(value ?? '').trim();
}

export function isNA(value) {
  return normalizeSerial(value).toUpperCase() === 'NA';
}

/**
 * Returns a Map<normalizedUpperSerial, rowIndices[]> for duplicate non-NA serials.
 */
export function getDuplicateSerialMap(rows = []) {
  const counts = new Map();
  rows.forEach((row, index) => {
    const val = normalizeSerial(row.serialNo);
    if (!val || isNA(val)) return;
    const key = val.toUpperCase();
    if (!counts.has(key)) counts.set(key, []);
    counts.get(key).push(index);
  });

  const duplicates = new Map();
  for (const [key, indices] of counts.entries()) {
    if (indices.length > 1) {
      duplicates.set(key, indices);
    }
  }
  return duplicates;
}

export function analyzeOrderIssues(order) {
  const rows = order?.rows || [];
  const duplicateMap = getDuplicateSerialMap(rows);

  const missingRa = !String(order?.raNo || '').trim();
  const missingCustomer = !String(order?.customerName || '').trim();
  const unmappedRows = rows.filter(
    (r) => r.needsMapping || !String(r.itemCode || '').trim()
  ).length;
  const missingSerials = rows.filter((r) => !normalizeSerial(r.serialNo)).length;
  const unmappedCity =
    Boolean(order?.needsCityMapping) ||
    !String(order?.city || '').trim() ||
    !String(order?.district || '').trim();

  return {
    duplicateMap,
    duplicateCount: duplicateMap.size,
    missingRa,
    missingCustomer,
    unmappedRows,
    missingSerials,
    unmappedCity,
    hasBlockers:
      missingRa ||
      missingCustomer ||
      duplicateMap.size > 0 ||
      unmappedRows > 0 ||
      missingSerials > 0 ||
      unmappedCity ||
      rows.length === 0,
  };
}

/**
 * Formats a Date as YYYY-MM-DD in IST (Asia/Kolkata) so midnight IST never shifts back a day.
 */
export function toDateInputValue(dateValue) {
  if (!dateValue) return '';
  const d = new Date(dateValue);
  if (Number.isNaN(d.getTime())) return '';
  const shifted = new Date(d.getTime() + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
