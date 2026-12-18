import { Router } from 'express';
import { ItemMaster } from '../models/ItemMaster.js';
import { CityMaster } from '../models/CityMaster.js';

const router = Router();

function normalizeAliases(aliases) {
  if (Array.isArray(aliases)) {
    return aliases.map((a) => String(a).trim().toLowerCase()).filter(Boolean);
  }
  if (typeof aliases === 'string') {
    return aliases
      .split(',')
      .map((a) => a.trim().toLowerCase())
      .filter(Boolean);
  }
  return [];
}

router.get('/items', async (_req, res, next) => {
  try {
    const items = await ItemMaster.find({ isActive: true })
      .sort({ canonicalDescription: 1 })
      .lean();
    return res.json({ items });
  } catch (err) {
    return next(err);
  }
});

router.post('/items', async (req, res, next) => {
  try {
    const {
      canonicalDescription,
      itemCode,
      aliases = [],
      defaultSerial = '',
      category = 'Hardware',
    } = req.body || {};

    if (!canonicalDescription || !itemCode) {
      return res
        .status(400)
        .json({ error: 'canonicalDescription and itemCode are required' });
    }

    const parsedAliases = normalizeAliases(aliases);
    const item = await ItemMaster.findOneAndUpdate(
      { canonicalDescription: String(canonicalDescription).trim() },
      {
        $set: {
          itemCode: String(itemCode).trim().toUpperCase(),
          defaultSerial: String(defaultSerial || '').trim(),
          category: String(category || 'Hardware').trim(),
          isActive: true,
        },
        $addToSet: {
          aliases: { $each: parsedAliases },
        },
      },
      { upsert: true, new: true }
    );

    return res.status(201).json({ item });
  } catch (err) {
    return next(err);
  }
});

router.put('/items/:id', async (req, res, next) => {
  try {
    const { canonicalDescription, itemCode, aliases, defaultSerial, category } =
      req.body || {};

    if (!canonicalDescription || !itemCode) {
      return res
        .status(400)
        .json({ error: 'canonicalDescription and itemCode are required' });
    }

    const item = await ItemMaster.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          canonicalDescription: String(canonicalDescription).trim(),
          itemCode: String(itemCode).trim().toUpperCase(),
          aliases: normalizeAliases(aliases),
          defaultSerial: String(defaultSerial || '').trim(),
          category: String(category || 'Hardware').trim(),
        },
      },
      { new: true, runValidators: true }
    );

    if (!item) {
      return res.status(404).json({ error: 'Item mapping not found' });
    }
    return res.json({ item });
  } catch (err) {
    return next(err);
  }
});

router.delete('/items/:id', async (req, res, next) => {
  try {
    const item = await ItemMaster.findByIdAndDelete(req.params.id);
    if (!item) {
      return res.status(404).json({ error: 'Item mapping not found' });
    }
    return res.json({ deleted: true, id: item._id });
  } catch (err) {
    return next(err);
  }
});

router.get('/cities', async (_req, res, next) => {
  try {
    const cities = await CityMaster.find({ isActive: true })
      .sort({ city: 1 })
      .lean();
    return res.json({ cities });
  } catch (err) {
    return next(err);
  }
});

router.post('/cities', async (req, res, next) => {
  try {
    const { city, district, aliases = [] } = req.body || {};
    if (!city || !district) {
      return res.status(400).json({ error: 'city and district are required' });
    }

    const parsedAliases = normalizeAliases(aliases);
    const entry = await CityMaster.findOneAndUpdate(
      { city: String(city).trim() },
      {
        $set: {
          district: String(district).trim(),
          isActive: true,
        },
        $addToSet: {
          aliases: { $each: parsedAliases },
        },
      },
      { upsert: true, new: true }
    );

    return res.status(201).json({ city: entry });
  } catch (err) {
    return next(err);
  }
});

router.put('/cities/:id', async (req, res, next) => {
  try {
    const { city, district, aliases } = req.body || {};
    if (!city || !district) {
      return res.status(400).json({ error: 'city and district are required' });
    }

    const entry = await CityMaster.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          city: String(city).trim(),
          district: String(district).trim(),
          aliases: normalizeAliases(aliases),
        },
      },
      { new: true, runValidators: true }
    );

    if (!entry) {
      return res.status(404).json({ error: 'City mapping not found' });
    }
    return res.json({ city: entry });
  } catch (err) {
    return next(err);
  }
});

router.delete('/cities/:id', async (req, res, next) => {
  try {
    const entry = await CityMaster.findByIdAndDelete(req.params.id);
    if (!entry) {
      return res.status(404).json({ error: 'City mapping not found' });
    }
    return res.json({ deleted: true, id: entry._id });
  } catch (err) {
    return next(err);
  }
});

export default router;
