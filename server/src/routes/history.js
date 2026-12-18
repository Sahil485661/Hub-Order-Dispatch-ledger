import { Router } from 'express';
import multer from 'multer';
import { SerialHistory } from '../models/SerialHistory.js';
import { importHistoryFromWorkbookBuffer } from '../services/excelService.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

const router = Router();

router.get('/', async (req, res, next) => {
  try {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
    const [total, entries] = await Promise.all([
      SerialHistory.countDocuments(),
      SerialHistory.find().sort({ importedAt: -1 }).limit(limit).lean(),
    ]);
    return res.json({ total, entries });
  } catch (err) {
    return next(err);
  }
});

router.post('/import', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ error: 'Please upload an .xlsx file in field "file".' });
    }
    const summary = await importHistoryFromWorkbookBuffer(req.file.buffer);
    return res.json({ summary });
  } catch (err) {
    return next(err);
  }
});

export default router;
