const crypto = require('node:crypto');
const AIPlatformError = require('../errors/AIPlatformError');

function invalidAuthConfig() {
  throw new AIPlatformError('Consumer authentication is not configured.', {
    status: 503,
    code: 'AUTH_CONFIG_INVALID',
  });
}

function parseConsumerKeys(value) {
  let parsed;
  try {
    parsed = JSON.parse(value || '');
  } catch {
    invalidAuthConfig();
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    invalidAuthConfig();
  }

  const entries = Object.entries(parsed);
  if (entries.length === 0) {
    invalidAuthConfig();
  }

  const consumers = Object.create(null);
  for (const [consumer, keys] of entries) {
    if (
      !consumer.trim()
      || !Array.isArray(keys)
      || keys.length === 0
      || keys.some((key) => typeof key !== 'string' || key.length === 0)
    ) {
      invalidAuthConfig();
    }
    consumers[consumer] = keys;
  }
  return consumers;
}

function constantTimeEqual(left, right) {
  const leftHash = crypto.createHash('sha256').update(left).digest();
  const rightHash = crypto.createHash('sha256').update(right).digest();
  return crypto.timingSafeEqual(leftHash, rightHash);
}

function createConsumerAuthenticator({ env = process.env } = {}) {
  const consumers = parseConsumerKeys(env.AI_PLATFORM_CONSUMER_KEYS);

  function authenticateConsumer(authorization) {
    const match = typeof authorization === 'string'
      ? authorization.match(/^Bearer ([^\s]+)$/i)
      : null;
    if (!match) {
      throw new AIPlatformError('A valid consumer credential is required.', {
        status: 401,
        code: 'UNAUTHORIZED',
      });
    }

    const suppliedKey = match[1];
    for (const [consumer, keys] of Object.entries(consumers)) {
      if (keys.some((configuredKey) => constantTimeEqual(suppliedKey, configuredKey))) {
        return { consumer };
      }
    }

    throw new AIPlatformError('A valid consumer credential is required.', {
      status: 401,
      code: 'UNAUTHORIZED',
    });
  }

  return {
    authenticateConsumer,
  };
}

function generateApiKey() {
  return crypto.randomBytes(32).toString('base64url');
}

module.exports = {
  createConsumerAuthenticator,
  generateApiKey,
  parseConsumerKeys,
};
