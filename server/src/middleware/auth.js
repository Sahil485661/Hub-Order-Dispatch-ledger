import crypto from 'node:crypto';
import { config } from '../config/env.js';

export const AUTH_COOKIE_NAME = 'huborder_token';
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

function base64UrlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input) {
  return Buffer.from(input, 'base64url').toString('utf8');
}

function signPayload(encodedPayload, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(encodedPayload)
    .digest('base64url');
}

export function createAuthToken(user, secret = config.authSecret) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: user.email,
    email: user.email,
    iat: now,
    exp: now + TOKEN_TTL_SECONDS,
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = signPayload(encoded, secret);
  return `${encoded}.${sig}`;
}

export function verifyAuthToken(token, secret = config.authSecret) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encoded, providedSig] = parts;
  const expectedSig = signPayload(encoded, secret);

  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(encoded));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function verifyPassword(inputPassword, expectedPassword) {
  const a = crypto.createHash('sha256').update(String(inputPassword || '')).digest();
  const b = crypto.createHash('sha256').update(String(expectedPassword || '')).digest();
  return crypto.timingSafeEqual(a, b);
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

export function extractTokenFromRequest(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[AUTH_COOKIE_NAME] || '';
}

export function requireAuth(req, res, next) {
  const token = extractTokenFromRequest(req);
  const payload = verifyAuthToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'Unauthorized: operator login required.' });
  }
  req.user = { email: payload.email };
  return next();
}
