import Fuse from 'fuse.js';

export function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function compactText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const FUSE_MATCH_THRESHOLD = 0.25;
const FUSE_SUGGESTION_THRESHOLD = 0.48;

/**
 * Resolves a parsed item rawText against ItemMaster records using:
 * 1) Exact normalized canonical match
 * 2) Exact normalized/compact alias match
 * 3) Fuse.js fuzzy matching (threshold-gated, never via LLM)
 * Returns { match, suggestions } where suggestions holds up to 3 close candidates.
 */
export function resolveItemWithSuggestions(rawText, itemMasters = []) {
  const candidate = String(rawText || '').trim();
  const norm = normalizeText(candidate);
  const compact = compactText(candidate);

  if (!norm || itemMasters.length === 0) {
    return { match: null, suggestions: [] };
  }

  // 1. Exact canonical match
  const exactCanonical = itemMasters.find(
    (item) => normalizeText(item.canonicalDescription) === norm
  );
  if (exactCanonical) {
    return { match: exactCanonical, suggestions: [] };
  }

  // 2. Exact alias match (normalized & compact, e.g. "cam 200l" == "CAM-200L")
  const exactAlias = itemMasters.find((item) =>
    (item.aliases || []).some(
      (alias) => normalizeText(alias) === norm || compactText(alias) === compact
    )
  );
  if (exactAlias) {
    return { match: exactAlias, suggestions: [] };
  }

  // 3. Fuse.js fuzzy match across canonicalDescription and aliases
  const searchEntries = [];
  for (const item of itemMasters) {
    const terms = new Set([item.canonicalDescription, ...(item.aliases || [])]);
    for (const term of terms) {
      const normTerm = normalizeText(term);
      if (normTerm.length >= 2) {
        searchEntries.push({ term: normTerm, item });
      }
    }
  }

  const fuse = new Fuse(searchEntries, {
    keys: ['term'],
    includeScore: true,
    threshold: FUSE_SUGGESTION_THRESHOLD,
    ignoreLocation: true,
    minMatchCharLength: 2,
  });

  const results = fuse.search(norm);
  if (results.length === 0) {
    return { match: null, suggestions: [] };
  }

  // Deduplicate suggestions by item._id or canonicalDescription
  const seen = new Set();
  const suggestions = [];
  for (const r of results) {
    const key = String(r.item.item._id || r.item.item.canonicalDescription);
    if (seen.has(key)) continue;
    seen.add(key);
    suggestions.push({
      _id: r.item.item._id,
      canonicalDescription: r.item.item.canonicalDescription,
      itemCode: r.item.item.itemCode,
      defaultSerial: r.item.item.defaultSerial || '',
      score: r.score ?? 1,
    });
    if (suggestions.length >= 3) break;
  }

  const best = results[0];
  if (best && (best.score ?? 1) <= FUSE_MATCH_THRESHOLD) {
    return { match: best.item.item, suggestions };
  }

  return { match: null, suggestions };
}

export function resolveItemMaster(rawText, matchedCanonicalOrMasters, maybeMasters) {
  // Support both (rawText, itemMasters) and legacy (rawText, matchedCanonical, itemMasters)
  const itemMasters = Array.isArray(matchedCanonicalOrMasters)
    ? matchedCanonicalOrMasters
    : maybeMasters || [];
  return resolveItemWithSuggestions(rawText, itemMasters).match;
}

/**
 * Resolves a parsed city string against CityMaster records using exact match then Fuse.js.
 * Preserves exact hub spellings (e.g., "Makarpura" -> "Vadoadara").
 */
export function resolveCityWithSuggestions(rawCity, cityMasters = []) {
  const normCity = normalizeText(rawCity);
  const compactCity = compactText(rawCity);

  if (!normCity || cityMasters.length === 0) {
    return { match: null, suggestions: [] };
  }

  // 1. Exact city name match
  const exactCity = cityMasters.find(
    (entry) => normalizeText(entry.city) === normCity
  );
  if (exactCity) {
    return { match: exactCity, suggestions: [] };
  }

  // 2. Exact alias match
  const exactAlias = cityMasters.find((entry) =>
    (entry.aliases || []).some(
      (alias) => normalizeText(alias) === normCity || compactText(alias) === compactCity
    )
  );
  if (exactAlias) {
    return { match: exactAlias, suggestions: [] };
  }

  // 3. Fuse.js fuzzy match
  const searchEntries = [];
  for (const entry of cityMasters) {
    const terms = new Set([entry.city, ...(entry.aliases || [])]);
    for (const term of terms) {
      const normTerm = normalizeText(term);
      if (normTerm.length >= 3) {
        searchEntries.push({ term: normTerm, entry });
      }
    }
  }

  const fuse = new Fuse(searchEntries, {
    keys: ['term'],
    includeScore: true,
    threshold: FUSE_SUGGESTION_THRESHOLD,
    ignoreLocation: true,
    minMatchCharLength: 3,
  });

  const results = fuse.search(normCity);
  if (results.length === 0) {
    return { match: null, suggestions: [] };
  }

  const seen = new Set();
  const suggestions = [];
  for (const r of results) {
    const key = String(r.item.entry._id || r.item.entry.city);
    if (seen.has(key)) continue;
    seen.add(key);
    suggestions.push({
      _id: r.item.entry._id,
      city: r.item.entry.city,
      district: r.item.entry.district,
      score: r.score ?? 1,
    });
    if (suggestions.length >= 3) break;
  }

  const best = results[0];
  if (best && (best.score ?? 1) <= FUSE_MATCH_THRESHOLD) {
    return { match: best.item.entry, suggestions };
  }

  return { match: null, suggestions };
}

export function resolveCityMaster(rawCity, cityMasters = []) {
  return resolveCityWithSuggestions(rawCity, cityMasters).match;
}
