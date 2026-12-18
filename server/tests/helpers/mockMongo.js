import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { vi } from 'vitest';
import { ItemMaster } from '../../src/models/ItemMaster.js';
import { CityMaster } from '../../src/models/CityMaster.js';
import { DispatchOrder } from '../../src/models/DispatchOrder.js';
import { SerialHistory } from '../../src/models/SerialHistory.js';
import { TelegramUpdate } from '../../src/models/TelegramUpdate.js';

function newObjectIdString() {
  return new mongoose.Types.ObjectId().toString();
}

function getByPath(obj, path) {
  return path.split('.').reduce((acc, part) => (acc == null ? undefined : acc[part]), obj);
}

function matchesCondition(docVal, cond) {
  if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date)) {
    if ('$ne' in cond) return String(docVal) !== String(cond.$ne);
    if ('$in' in cond) {
      const set = new Set(cond.$in.map((v) => String(v)));
      if (Array.isArray(docVal)) return docVal.some((v) => set.has(String(v)));
      return set.has(String(docVal));
    }
  }
  if (Array.isArray(docVal)) {
    return docVal.some((item) => matchesCondition(item, cond));
  }
  return String(docVal) === String(cond);
}

function matchesFilter(doc, filter = {}) {
  for (const [key, cond] of Object.entries(filter)) {
    if (key.includes('.')) {
      const [arrKey, subKey] = key.split('.');
      const arr = doc[arrKey];
      if (Array.isArray(arr)) {
        const anyMatch = arr.some((el) => matchesCondition(el?.[subKey], cond));
        if (!anyMatch) return false;
      } else {
        if (!matchesCondition(getByPath(doc, key), cond)) return false;
      }
    } else {
      if (!matchesCondition(doc[key], cond)) return false;
    }
  }
  return true;
}

function cloneDoc(doc) {
  if (doc === null || typeof doc !== 'object') return doc;
  const plain = Array.isArray(doc) ? [] : {};
  for (const key of Object.keys(doc)) {
    const val = doc[key];
    if (typeof val === 'function') continue;
    plain[key] = structuredClone(val);
  }
  return plain;
}

function makeQuery(items, filter = {}) {
  let result = items.filter((d) => matchesFilter(d, filter)).map(cloneDoc);
  const query = {
    sort(spec = {}) {
      const [[field, dir]] = Object.entries(spec);
      if (field) {
        result.sort((a, b) => {
          const va = a[field] ?? '';
          const vb = b[field] ?? '';
          if (va < vb) return dir < 0 ? 1 : -1;
          if (va > vb) return dir < 0 ? -1 : 1;
          return 0;
        });
      }
      return query;
    },
    limit(n) {
      result = result.slice(0, n);
      return query;
    },
    lean() {
      return Promise.resolve(result);
    },
    then(resolve, reject) {
      return Promise.resolve(result).then(resolve, reject);
    },
  };
  return query;
}

function attachMockModel(Model, store, { onSaveNormalize, uniqueKeys = [] } = {}) {
  function wrapDoc(raw) {
    const doc = cloneDoc(raw);
    Object.defineProperty(doc, 'toObject', {
      value: () => cloneDoc(doc),
      enumerable: false,
      configurable: true,
    });
    Object.defineProperty(doc, 'save', {
      value: async () => {
        if (onSaveNormalize) onSaveNormalize(doc);
        doc.updatedAt = new Date();
        const idx = store.findIndex((d) => String(d._id) === String(doc._id));
        if (idx >= 0) {
          store[idx] = cloneDoc(doc);
        } else {
          store.push(cloneDoc(doc));
        }
        return wrapDoc(doc);
      },
      enumerable: false,
      configurable: true,
    });
    return doc;
  }

  vi.spyOn(Model, 'find').mockImplementation((filter = {}) => {
    const q = makeQuery(store, filter);
    const origThen = q.then.bind(q);
    q.then = (resolve, reject) =>
      origThen((docs) => docs.map(wrapDoc)).then(resolve, reject);
    return q;
  });

  vi.spyOn(Model, 'findOne').mockImplementation((filter = {}) => {
    const found = store.find((d) => matchesFilter(d, filter));
    const val = found ? wrapDoc(found) : null;
    return {
      lean: async () => (found ? cloneDoc(found) : null),
      then: (resolve, reject) => Promise.resolve(val).then(resolve, reject),
    };
  });

  vi.spyOn(Model, 'findById').mockImplementation((id) => {
    const found = store.find((d) => String(d._id) === String(id));
    const val = found ? wrapDoc(found) : null;
    return {
      lean: async () => (found ? cloneDoc(found) : null),
      then: (resolve, reject) => Promise.resolve(val).then(resolve, reject),
    };
  });

  vi.spyOn(Model, 'countDocuments').mockImplementation(async (filter = {}) => {
    return store.filter((d) => matchesFilter(d, filter)).length;
  });

  vi.spyOn(Model, 'create').mockImplementation(async (payload) => {
    const doc = cloneDoc(payload);
    doc._id = doc._id || newObjectIdString();
    doc.createdAt = doc.createdAt || new Date();
    doc.updatedAt = new Date();
    if (Array.isArray(doc.rows)) {
      doc.rows = doc.rows.map((r) => ({ ...r, _id: r._id || newObjectIdString() }));
    }
    if (onSaveNormalize) onSaveNormalize(doc);

    for (const keyTuple of uniqueKeys) {
      const conflict = store.find((existing) =>
        keyTuple.every((k) => String(existing[k]) === String(doc[k]))
      );
      if (conflict) {
        const err = new Error(`E11000 duplicate key error on ${keyTuple.join(',')}`);
        err.code = 11000;
        throw err;
      }
    }

    store.push(cloneDoc(doc));
    return wrapDoc(doc);
  });

  vi.spyOn(Model, 'findOneAndUpdate').mockImplementation(
    async (filter, update = {}, opts = {}) => {
      let existing = store.find((d) => matchesFilter(d, filter));
      if (!existing && !opts.upsert) return null;

      if (!existing) {
        existing = {
          _id: newObjectIdString(),
          createdAt: new Date(),
          ...filter,
          ...(update.$setOnInsert || {}),
        };
        store.push(existing);
      }

      if (update.$set) {
        Object.assign(existing, cloneDoc(update.$set));
      }
      if (update.$addToSet) {
        for (const [field, spec] of Object.entries(update.$addToSet)) {
          const cur = Array.isArray(existing[field]) ? existing[field] : [];
          const toAdd = spec?.$each || [spec];
          existing[field] = Array.from(new Set([...cur, ...toAdd]));
        }
      }
      existing.updatedAt = new Date();
      return wrapDoc(existing);
    }
  );

  vi.spyOn(Model, 'findByIdAndUpdate').mockImplementation(
    async (id, update = {}) => {
      const existing = store.find((d) => String(d._id) === String(id));
      if (!existing) return null;
      if (update.$set) Object.assign(existing, cloneDoc(update.$set));
      existing.updatedAt = new Date();
      return wrapDoc(existing);
    }
  );

  vi.spyOn(Model, 'findByIdAndDelete').mockImplementation(async (id) => {
    const idx = store.findIndex((d) => String(d._id) === String(id));
    if (idx === -1) return null;
    const [removed] = store.splice(idx, 1);
    return wrapDoc(removed);
  });

  vi.spyOn(Model, 'deleteOne').mockImplementation(async (filter = {}) => {
    const idx = store.findIndex((d) => matchesFilter(d, filter));
    if (idx === -1) return { deletedCount: 0 };
    store.splice(idx, 1);
    return { deletedCount: 1 };
  });

  vi.spyOn(Model, 'bulkWrite').mockImplementation(async (ops = []) => {
    let upsertedCount = 0;
    let modifiedCount = 0;
    for (const op of ops) {
      if (op.updateOne) {
        const { filter, update, upsert } = op.updateOne;
        const existing = store.find((d) => matchesFilter(d, filter));
        if (existing) {
          if (update.$set) Object.assign(existing, cloneDoc(update.$set));
          existing.updatedAt = new Date();
          modifiedCount += 1;
        } else if (upsert) {
          const doc = {
            _id: newObjectIdString(),
            createdAt: new Date(),
            updatedAt: new Date(),
            ...cloneDoc(filter),
            ...(update.$setOnInsert ? cloneDoc(update.$setOnInsert) : {}),
            ...(update.$set ? cloneDoc(update.$set) : {}),
          };
          store.push(doc);
          upsertedCount += 1;
        }
      }
    }
    return { upsertedCount, modifiedCount };
  });
}

export function setupInMemoryDb(seedItems = [], seedCities = []) {
  const stores = {
    items: [],
    cities: [],
    orders: [],
    history: [],
    telegramUpdates: [],
  };

  for (const item of seedItems) {
    stores.items.push({
      _id: newObjectIdString(),
      isActive: true,
      defaultSerial: '',
      category: 'Hardware',
      ...cloneDoc(item),
      aliases: (item.aliases || []).map((a) => String(a).trim().toLowerCase()),
    });
  }

  for (const city of seedCities) {
    stores.cities.push({
      _id: newObjectIdString(),
      isActive: true,
      ...cloneDoc(city),
      aliases: (city.aliases || []).map((a) => String(a).trim().toLowerCase()),
    });
  }

  attachMockModel(ItemMaster, stores.items, {
    uniqueKeys: [['canonicalDescription']],
  });
  attachMockModel(CityMaster, stores.cities, {
    uniqueKeys: [['city']],
  });
  attachMockModel(DispatchOrder, stores.orders, {
    onSaveNormalize: (doc) => {
      if (doc.raNo) doc.raNoSend = doc.raNo;
      if (Array.isArray(doc.rows)) {
        const total = doc.rows.length;
        doc.rows = doc.rows.map((r) => ({
          ...r,
          _id: r._id || newObjectIdString(),
          qty: 1,
          count: total,
        }));
      }
      if (!doc.approved) {
        doc.status = 'DRAFT';
      } else if (doc.rows?.length > 0 && doc.rows.every((r) => Boolean(r.pastedToExcel))) {
        doc.status = 'PASTED';
      } else {
        doc.status = 'READY';
      }
    },
  });
  attachMockModel(SerialHistory, stores.history, {
    uniqueKeys: [['raNo', 'serialNoUpper']],
  });
  attachMockModel(TelegramUpdate, stores.telegramUpdates, {
    uniqueKeys: [['updateId']],
  });

  return stores;
}
