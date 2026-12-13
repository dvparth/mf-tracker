const AIPlatformError = require('../errors/AIPlatformError');

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function createConsumerRateLimiter({ env = process.env } = {}) {
  const maxRequests = positiveInteger(env.AI_PLATFORM_RATE_LIMIT_MAX, 60);
  const windowMs = positiveInteger(env.AI_PLATFORM_RATE_LIMIT_WINDOW_MS, 60_000);
  const consumers = new Map();

  function middleware(req, res, next) {
    const consumer = req.authenticatedConsumer;
    if (!consumer) {
      return next(new AIPlatformError('A consumer credential is required.', {
        status: 401,
        code: 'UNAUTHORIZED',
      }));
    }

    const now = Date.now();
    let entry = consumers.get(consumer);
    if (!entry || now >= entry.resetAt) {
      entry = {
        count: 0,
        resetAt: now + windowMs,
      };
      consumers.set(consumer, entry);
    }

    entry.count += 1;
    if (entry.count > maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.set('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests.',
          retryAfterSeconds,
        },
      });
    }

    return next();
  }

  return {
    middleware,
  };
}

module.exports = {
  createConsumerRateLimiter,
};
