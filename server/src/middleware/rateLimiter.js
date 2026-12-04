const rateLimit = require('express-rate-limit');
const config = require('../config');
const { getRedisClient } = require('../config/redis');
const logger = require('../config/logger');

/**
 * Global rate limiter — generous in dev / localhost
 */
const globalLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.env === 'development' ? 10000 : config.rateLimit.maxRequests,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => config.env === 'development' || req.ip === '127.0.0.1' || req.ip === '::1',
  message: {
    success: false,
    message: 'Too many requests, please try again later',
    errorCode: 'RATE_LIMIT_EXCEEDED',
  },
});

/**
 * Auth rate limiter for login/register endpoints.
 */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: config.env === 'development' ? 500 : 100,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => config.env === 'development' || req.ip === '127.0.0.1' || req.ip === '::1',
  message: {
    success: false,
    message: 'Too many authentication attempts, please try again later',
    errorCode: 'RATE_LIMIT_EXCEEDED',
  },
});

// In-memory store fallback when Redis is unavailable or in test mode
const memoryRateStore = new Map();

function resetInMemoryRateLimits() {
  memoryRateStore.clear();
}

async function consumeRateLimitWindow(key, maxRequests, windowMs) {
  const redis = getRedisClient();

  if (redis && redis.status === 'ready') {
    try {
      const results = await redis
        .multi()
        .incr(key)
        .pttl(key)
        .exec();

      if (results?.[0]?.[0]) throw results[0][0];
      const count = Number(results?.[0]?.[1] || 1);
      let ttlMs = Number(results?.[1]?.[1] ?? -1);

      if (count === 1 || ttlMs < 0) {
        await redis.pexpire(key, windowMs);
        ttlMs = windowMs;
      }

      return {
        count,
        remaining: Math.max(0, maxRequests - count),
        resetMs: ttlMs > 0 ? ttlMs : windowMs,
        exceeded: count > maxRequests,
      };
    } catch (err) {
      logger.warn('Redis rate-limiter fallback to memory', { error: err.message });
    }
  }

  const now = Date.now();
  const entry = memoryRateStore.get(key);
  if (!entry || entry.resetAt <= now) {
    memoryRateStore.set(key, { count: 1, resetAt: now + windowMs });
    return {
      count: 1,
      remaining: Math.max(0, maxRequests - 1),
      resetMs: windowMs,
      exceeded: 1 > maxRequests,
    };
  }

  entry.count += 1;
  return {
    count: entry.count,
    remaining: Math.max(0, maxRequests - entry.count),
    resetMs: Math.max(0, entry.resetAt - now),
    exceeded: entry.count > maxRequests,
  };
}

/**
 * AI Assistant Redis-backed rate limiter (with graceful in-memory fallback).
 * Limits authenticated customers and guests separately by user ID or IP.
 */
function createAiLimiter(overrides = {}) {
  return async (req, res, next) => {
    try {
      const windowMs = overrides.windowMs || config.gemini?.rateLimitWindowMs || 60 * 1000;
      const maxCustomer = overrides.maxCustomer ?? config.gemini?.rateLimitMaxCustomer ?? 20;
      const maxGuest = overrides.maxGuest ?? config.gemini?.rateLimitMaxGuest ?? 8;

      const isAuthenticated = Boolean(req.user?.id);
      const maxRequests = isAuthenticated ? maxCustomer : maxGuest;
      const prefix = overrides.keyPrefix || 'fixit:ai:rl';
      const key = isAuthenticated
        ? `${prefix}:user:${req.user.id}`
        : `${prefix}:ip:${req.ip || 'unknown'}`;

      const result = await consumeRateLimitWindow(key, maxRequests, windowMs);

      res.setHeader('RateLimit-Limit', String(maxRequests));
      res.setHeader('RateLimit-Remaining', String(result.remaining));
      res.setHeader('RateLimit-Reset', String(Math.ceil(result.resetMs / 1000)));

      if (result.exceeded) {
        return res.status(429).json({
          success: false,
          message: 'Too many AI assistant requests. Please wait a moment and try again.',
          errorCode: 'RATE_LIMIT_EXCEEDED',
        });
      }

      return next();
    } catch (err) {
      logger.warn('AI rate limiter error — allowing request safely', { error: err.message });
      return next();
    }
  };
}

const aiLimiter = createAiLimiter();

module.exports = {
  globalLimiter,
  authLimiter,
  aiLimiter,
  createAiLimiter,
  resetInMemoryRateLimits,
};
