import crypto from 'node:crypto';
import { Router } from 'express';
import { config } from '../config/env.js';
import { TelegramUpdate } from '../models/TelegramUpdate.js';
import { createDraftOrderFromMessage } from '../services/orderParserService.js';

function constantTimeMatch(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (!bufA.length || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function sendTelegramReply(chatId, text) {
  if (!config.telegramBotToken) return;
  const url = `https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`;
  await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
    }),
  });
}

export function createTelegramRouter({ replyFn = sendTelegramReply } = {}) {
  const router = Router();

  router.post('/webhook', async (req, res, next) => {
    try {
      const expectedSecret = config.telegramWebhookSecret;
      const providedSecret = req.headers['x-telegram-bot-api-secret-token'];

      if (!expectedSecret || !constantTimeMatch(providedSecret, expectedSecret)) {
        return res.status(401).json({ error: 'Invalid Telegram webhook secret.' });
      }

      const update = req.body || {};
      const updateId = update.update_id;
      const msg = update.message || update.edited_message;
      const chatId = msg?.chat?.id !== undefined ? String(msg.chat.id) : '';
      const text = typeof msg?.text === 'string' ? msg.text.trim() : '';

      if (!chatId || !config.telegramAllowedChatIds.includes(chatId)) {
        return res.status(403).json({ error: 'Chat ID is not allow-listed.' });
      }

      if (updateId !== undefined && updateId !== null) {
        const existingUpdate = await TelegramUpdate.findOne({
          updateId: Number(updateId),
        }).lean();
        if (existingUpdate) {
          return res.json({ ok: true, deduplicated: true });
        }
      }

      if (!text) {
        return res.json({ ok: true, ignored: true, reason: 'No text message' });
      }

      const { order } = await createDraftOrderFromMessage(text, {
        createdFrom: {
          source: 'telegram',
          chatId,
          messageId: msg.message_id ? String(msg.message_id) : '',
          updateId: updateId !== undefined ? Number(updateId) : null,
        },
      });

      if (updateId !== undefined && updateId !== null) {
        await TelegramUpdate.findOneAndUpdate(
          { updateId: Number(updateId) },
          {
            $setOnInsert: {
              updateId: Number(updateId),
              chatId,
              orderId: order._id,
            },
          },
          { upsert: true, new: true }
        );
      }

      // Reply only with review link + RA NO. (never include customer/engineer PII in reply per M-04)
      const reviewUrl = `${config.appBaseUrl}/orders/${order._id}`;
      const raLabel = order.raNo ? `RA ${order.raNo}` : 'Draft Order';
      await replyFn(chatId, `${raLabel} parsed (${order.rows.length} units). Review: ${reviewUrl}`);

      return res.status(201).json({
        ok: true,
        orderId: order._id,
        reviewUrl,
      });
    } catch (err) {
      if (err.status === 409) {
        return res.status(200).json({ ok: true, duplicateMessage: true });
      }
      return next(err);
    }
  });

  return router;
}

export default createTelegramRouter();
