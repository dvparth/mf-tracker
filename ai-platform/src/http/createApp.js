const express = require('express');
const AIPlatformError = require('../errors/AIPlatformError');
const { createAIClient } = require('../core/aiClient');
const { validateRequest } = require('../core/requestValidator');
const { createConsumerAuthenticator } = require('../auth/consumerAuth');
const { createConsumerRateLimiter } = require('./rateLimiter');
const packageMetadata = require('../../package.json');

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function executeWithTimeout(promise, timeoutMs) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new AIPlatformError('AI execution timed out.', {
        status: 504,
        code: 'EXECUTION_TIMEOUT',
      }));
    }, timeoutMs);
  });

  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

function errorHandler(error, _req, res, _next) {
  if (error?.type === 'entity.too.large') {
    return res.status(413).json({
      error: {
        code: 'REQUEST_TOO_LARGE',
        message: 'Request body exceeds the allowed size.',
      },
    });
  }
  if (error instanceof SyntaxError && error?.status === 400 && 'body' in error) {
    return res.status(400).json({
      error: {
        code: 'INVALID_REQUEST',
        message: 'Request body must be valid JSON.',
      },
    });
  }

  const status = Number.isInteger(error?.status) && error.status >= 400 && error.status < 600
    ? error.status
    : 500;
  const code = typeof error?.code === 'string' && error.code
    ? error.code
    : 'INTERNAL_ERROR';
  const message = error instanceof AIPlatformError
    ? error.message
    : 'The AI execution service could not complete the request.';

  return res.status(status).json({
    error: {
      code,
      message,
      ...(error?.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
    },
  });
}

function createApp({
  env = process.env,
  client = createAIClient({ env }),
  authenticator = createConsumerAuthenticator({ env }),
  rateLimiter = createConsumerRateLimiter({ env }),
} = {}) {
  const app = express();
  const requestBodyLimit = env.AI_PLATFORM_REQUEST_BODY_LIMIT || '256kb';
  const executionTimeoutMs = positiveInteger(
    env.AI_PLATFORM_EXECUTION_TIMEOUT_MS,
    30_000,
  );

  app.disable('x-powered-by');
  app.set('trust proxy', env.NODE_ENV === 'production' ? 1 : false);

  app.use((req, res, next) => {
    if (env.NODE_ENV === 'production') {
      const forwardedProtocol = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
      if (!req.secure && forwardedProtocol !== 'https') {
        return res.status(403).json({
          error: {
            code: 'HTTPS_REQUIRED',
            message: 'HTTPS is required.',
          },
        });
      }
    }
    return next();
  });

  app.use(express.json({ limit: requestBodyLimit }));

  app.get('/health', (_req, res) => {
    return res.json({
      status: 'ok',
      service: 'ai-execution-platform',
      version: packageMetadata.version,
    });
  });

  app.post('/v1/execute', (req, res, next) => {
    try {
      const auth = authenticator.authenticateConsumer(req.get('authorization'));
      req.authenticatedConsumer = auth.consumer;
      return next();
    } catch (error) {
      return next(error);
    }
  }, rateLimiter.middleware, async (req, res, next) => {
    try {
      validateRequest(req.body);
      const result = await executeWithTimeout(
        client.generate(req.body),
        executionTimeoutMs,
      );
      return res.json(result);
    } catch (error) {
      return next(error);
    }
  });

  app.use(errorHandler);
  return app;
}

module.exports = {
  createApp,
  errorHandler,
  executeWithTimeout,
};
