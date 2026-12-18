const IST_OFFSET_MS = 330 * 60 * 1000;
const MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function toISTShiftedDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const ts = Number.isNaN(d.getTime()) ? Date.now() : d.getTime();
  return new Date(ts + IST_OFFSET_MS);
}

/**
 * Returns IST (Asia/Kolkata) calendar components { year, month, day } for any Date.
 */
export function getISTCalendarParts(date = new Date()) {
  const shifted = toISTShiftedDate(date);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(), // 0-indexed
    day: shifted.getUTCDate(),
  };
}

/**
 * Returns a Date representing midnight IST (00:00:00+05:30) of the IST calendar day.
 */
export function getISTDate(now = new Date()) {
  const { year, month, day } = getISTCalendarParts(now);
  const utcMidnightMs = Date.UTC(year, month, day, 0, 0, 0) - IST_OFFSET_MS;
  return new Date(utcMidnightMs);
}

/**
 * Formats a Date as YYYY-MM-DD in Asia/Kolkata timezone (never shifts backward around IST midnight).
 */
export function formatISTDateInput(date = new Date()) {
  const { year, month, day } = getISTCalendarParts(date);
  const mm = String(month + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

/**
 * Formats a Date as DD-MMM-YY in Asia/Kolkata timezone (e.g. "02-Jan-26").
 */
export function formatExcelDispatchDate(date = new Date()) {
  const { year, month, day } = getISTCalendarParts(date);
  const dd = String(day).padStart(2, '0');
  const mmm = MONTHS_SHORT[month];
  const yy = String(year).slice(-2);
  return `${dd}-${mmm}-${yy}`;
}
