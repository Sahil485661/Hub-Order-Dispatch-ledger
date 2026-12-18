import crypto from 'node:crypto';
import { config } from '../config/env.js';
import { ItemMaster } from '../models/ItemMaster.js';
import { CityMaster } from '../models/CityMaster.js';
import { DispatchOrder } from '../models/DispatchOrder.js';
import { getISTDate } from '../utils/dateUtils.js';
import { parseTelegramMessage } from './geminiParser.js';
import {
  resolveCityWithSuggestions,
  resolveItemWithSuggestions,
} from './lookupService.js';

export function computeMessageHash(rawMessage) {
  const normalized = String(rawMessage || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

/**
 * Expands parsed items into unit-level rows (qty = 1 per row),
 * resolves ItemMaster & CityMaster lookups in code (never via LLM),
 * applies IST defaults ("LOC Ready ", "FabHr"), and sets C & D = raNo.
 */
export function resolveAndExpandOrder(
  parsed,
  { itemMasters = [], cityMasters = [], overrides = {}, rawMessage = '', parserMeta = {} } = {}
) {
  const warnings = [...(parserMeta.warnings || [])];

  const raNo = String(parsed.raNo || '').trim();
  const customerName = String(parsed.customerName || '').trim();
  const rawCity = String(parsed.city || '').trim();

  if (!raNo) {
    warnings.push('Missing RA NO. — must be filled before marking READY.');
  }
  if (!customerName) {
    warnings.push('Missing Customer Name — must be filled before marking READY.');
  }

  // Resolve City -> District via lookupService (Fuse.js + exact aliases)
  const { match: cityMatch, suggestions: citySuggestions } =
    resolveCityWithSuggestions(rawCity, cityMasters);
  const resolvedCity = cityMatch ? cityMatch.city : rawCity;
  const resolvedDistrict = cityMatch ? cityMatch.district : '';
  const needsCityMapping = !cityMatch;

  if (needsCityMapping) {
    warnings.push(
      resolvedCity
        ? `Unmapped city "${resolvedCity}" — District needs manual mapping.`
        : 'City not detected in message — City/District needs manual entry.'
    );
  }

  const defaultRemarks =
    overrides.remarks !== undefined ? overrides.remarks : config.defaults.remarks;

  // Expand each item with qty N into N unit-level rows (qty: 1 each)
  const expandedRows = [];
  const itemSuggestionsByRow = [];

  for (const item of parsed.items || []) {
    const qty = Number(item.qty);
    if (!Number.isInteger(qty) || qty <= 0) {
      const err = new Error(`Invalid item quantity "${item.qty}" for "${item.rawText}".`);
      err.status = 400;
      throw err;
    }

    const { match: matchedItem, suggestions } = resolveItemWithSuggestions(
      item.rawText,
      itemMasters
    );

    const needsMapping = !matchedItem;
    if (needsMapping) {
      warnings.push(`Unmapped item "${item.rawText}" — Item Code needs manual mapping.`);
    }

    const itemCode = matchedItem ? matchedItem.itemCode : '';
    const itemDescription = matchedItem
      ? matchedItem.canonicalDescription
      : item.rawText;
    const defaultSerial = matchedItem ? matchedItem.defaultSerial || '' : '';
    const isNonSerialized = defaultSerial.toUpperCase() === 'NA';

    for (let i = 0; i < qty; i += 1) {
      expandedRows.push({
        itemCode,
        itemDescription,
        rawItemText: item.rawText,
        serialNo: defaultSerial,
        qty: 1,
        count: 0, // updated below
        needsMapping,
        isNonSerialized,
        pastedToExcel: false,
        pastedAt: null,
        pasteBatchId: '',
        remarks: defaultRemarks,
      });
      itemSuggestionsByRow.push(needsMapping ? suggestions : []);
    }
  }

  if (expandedRows.length === 0) {
    warnings.push('No items were extracted from the message.');
  }

  const totalUnits = expandedRows.length;
  for (const row of expandedRows) {
    row.count = totalUnits;
  }

  const hasMissingCoreField = !raNo || !customerName || !resolvedCity;
  const needsReview = Boolean(
    parserMeta.needsReview ||
      parserMeta.usedFallback ||
      hasMissingCoreField ||
      needsCityMapping ||
      expandedRows.some((r) => r.needsMapping)
  );

  return {
    orderPayload: {
      raNo,
      raNoSend: raNo,
      customerName,
      engineerName: String(parsed.engineerName || '').trim(),
      city: resolvedCity,
      district: resolvedDistrict,
      needsCityMapping,
      coordinator: overrides.coordinator || config.defaults.coordinator,
      partner: overrides.partner || config.defaults.partner,
      remarks: defaultRemarks,
      consignmentNo: String(parsed.consignmentNo || '').trim(),
      dispatchDate: overrides.dispatchDate
        ? new Date(overrides.dispatchDate)
        : getISTDate(),
      rawMessage,
      rawMessageHash: computeMessageHash(rawMessage),
      needsReview,
      approved: false,
      createdFrom: overrides.createdFrom || { source: 'web' },
      parserMeta: {
        provider: parserMeta.provider || 'rules',
        model: parserMeta.model || '',
        usedFallback: Boolean(parserMeta.usedFallback),
        warnings,
      },
      status: 'DRAFT',
      rows: expandedRows,
    },
    suggestions: {
      citySuggestions,
      itemSuggestionsByRow,
    },
  };
}

/**
 * End-to-end ingest flow:
 * Checks duplicate submission, runs rules-first parser (+ LLM fallback),
 * resolves masters, expands unit rows, and persists a DRAFT DispatchOrder.
 */
export async function createDraftOrderFromMessage(rawMessage, overrides = {}) {
  const rawMessageHash = computeMessageHash(rawMessage);

  if (!overrides.allowDuplicate) {
    const existingDuplicate = await DispatchOrder.findOne({ rawMessageHash }).lean();
    if (existingDuplicate) {
      const err = new Error(
        `Duplicate message detected: RA ${existingDuplicate.raNo || '(pending)'} already exists for this exact message.`
      );
      err.status = 409;
      err.existingOrderId = existingDuplicate._id;
      err.raNo = existingDuplicate.raNo;
      throw err;
    }
  }

  const [itemMasters, cityMasters] = await Promise.all([
    ItemMaster.find({ isActive: true }).lean(),
    CityMaster.find({ isActive: true }).lean(),
  ]);

  const { parsed, meta } = await parseTelegramMessage(rawMessage, {
    cityMasters,
    llmCaller: overrides.llmCaller || null,
  });

  const { orderPayload, suggestions } = resolveAndExpandOrder(parsed, {
    itemMasters,
    cityMasters,
    overrides,
    rawMessage,
    parserMeta: meta,
  });

  const order = await DispatchOrder.create(orderPayload);
  return { order, suggestions };
}
