import dotenv from 'dotenv';

dotenv.config();

function parseCsvList(value) {
  return String(value || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

export const config = {
  port: Number(process.env.PORT || 4000),
  mongodbUri:
    (process.env.MONGO_URI || process.env.MONGODB_URI || '').trim() ||
    'mongodb://127.0.0.1:27017/huborder',
  authSecret:
    process.env.AUTH_SECRET || 'dev-insecure-huborder-secret-change-in-prod',
  operatorEmail: (process.env.OPERATOR_EMAIL || 'amil@hub.local').trim().toLowerCase(),
  operatorPassword: process.env.OPERATOR_PASSWORD || 'huborder123',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  appBaseUrl: (process.env.APP_BASE_URL || 'http://localhost:5173').replace(/\/$/, ''),
  corsOrigins: parseCsvList(
    process.env.CORS_ORIGINS || 'http://localhost:5173,http://localhost:4000'
  ).map((o) => o.replace(/\/$/, '')),

  telegramBotToken: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
  telegramWebhookSecret: (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim(),
  telegramAllowedChatIds: parseCsvList(process.env.TELEGRAM_ALLOWED_CHAT_IDS),

  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  geminiTimeoutMs: Number(process.env.GEMINI_TIMEOUT_MS || 10000),
  allowFallbackParser: process.env.ALLOW_FALLBACK_PARSER !== 'false',

  defaults: {
    coordinator: process.env.DEFAULT_COORDINATOR || 'Yuvrajsinh.Vala',
    partner: process.env.DEFAULT_PARTNER || 'FabHr',
    // Trailing space matches amil.xlsx "LOC Ready " convention per PRD/test cases
    remarks: process.env.DEFAULT_REMARKS ?? 'LOC Ready ',
    raNoCMode: process.env.RA_NO_C_MODE === 'first' ? 'first' : 'all',
  },

  rateLimit: {
    parseMax: Number(process.env.PARSE_RATE_LIMIT_MAX || 30),
    loginMax: Number(process.env.LOGIN_RATE_LIMIT_MAX || 20),
  },
};
