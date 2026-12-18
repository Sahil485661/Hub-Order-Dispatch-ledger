import rateLimit from 'express-rate-limit';
import { config } from '../config/env.js';

export function createParseRateLimiter(max = config.rateLimit.parseMax) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'Too many parse requests. Please wait a moment and try again.',
    },
  });
}

export function createLoginRateLimiter(max = config.rateLimit.loginMax) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'Too many login attempts. Please try again later.',
    },
  });
}
