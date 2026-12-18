import { Router } from 'express';
import { config } from '../config/env.js';
import {
  AUTH_COOKIE_NAME,
  createAuthToken,
  requireAuth,
  verifyPassword,
} from '../middleware/auth.js';
import { createLoginRateLimiter } from '../middleware/rateLimit.js';

export function createAuthRouter({ loginLimiter = createLoginRateLimiter() } = {}) {
  const router = Router();

  router.post('/login', loginLimiter, (req, res) => {
    const { email = '', password = '' } = req.body || {};

    if (!password) {
      return res.status(400).json({ error: 'Password is required.' });
    }

    const normalizedEmail = String(email || '').trim().toLowerCase();
    const emailMatches =
      !normalizedEmail || normalizedEmail === config.operatorEmail;
    const passwordMatches = verifyPassword(password, config.operatorPassword);

    if (!emailMatches || !passwordMatches) {
      return res.status(401).json({ error: 'Invalid operator credentials.' });
    }

    const user = { email: config.operatorEmail };
    const token = createAuthToken(user);

    res.cookie(AUTH_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: config.cookieSecure ? 'none' : 'lax',
      secure: config.cookieSecure,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return res.json({ token, user });
  });

  router.post('/logout', (_req, res) => {
    res.clearCookie(AUTH_COOKIE_NAME, {
      httpOnly: true,
      sameSite: config.cookieSecure ? 'none' : 'lax',
      secure: config.cookieSecure,
    });
    return res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    return res.json({ user: req.user });
  });

  return router;
}

export default createAuthRouter();
