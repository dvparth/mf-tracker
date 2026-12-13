const axios = require('axios');
const AIExecutionError = require('../errors/AIExecutionError');

const DEFAULT_NETWORK_TIMEOUT_MS = 30_000;

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function normalizeRemoteResponse(data) {
  if (
    !data
    || typeof data !== 'object'
    || typeof data.reply !== 'string'
    || !data.reply.trim()
    || typeof data.model !== 'string'
    || !data.model.trim()
    || typeof data.provider !== 'string'
    || !data.provider.trim()
  ) {
    throw new AIExecutionError('AI execution service returned an invalid response.', {
      status: 502,
      code: 'INVALID_REMOTE_RESPONSE',
    });
  }

  return {
    reply: data.reply,
    model: data.model,
    provider: data.provider,
  };
}

function normalizeRemoteError(error) {
  const status = error?.response?.status;
  if (status === 401) {
    return new AIExecutionError('AI execution authentication failed.', {
      status: 401,
      code: 'AI_PLATFORM_AUTH_FAILED',
    });
  }
  if (status === 400) {
    return new AIExecutionError('AI execution request was invalid.', {
      status: 400,
      code: 'AI_PLATFORM_INVALID_REQUEST',
    });
  }
  if (status === 429) {
    const retryAfter = Number(error?.response?.headers?.['retry-after']);
    return new AIExecutionError('AI execution service is rate-limited.', {
      status: 429,
      code: 'AI_PLATFORM_RATE_LIMITED',
      retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.ceil(retryAfter)
        : null,
    });
  }
  if (error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT') {
    return new AIExecutionError('AI execution request timed out.', {
      status: 504,
      code: 'AI_PLATFORM_TIMEOUT',
    });
  }
  if (status === 504) {
    return new AIExecutionError('AI execution request timed out.', {
      status: 504,
      code: 'AI_PLATFORM_TIMEOUT',
    });
  }
  if (Number.isInteger(status) && status >= 400 && status < 600) {
    return new AIExecutionError('AI execution service request failed.', {
      status,
      code: 'AI_PLATFORM_REQUEST_FAILED',
    });
  }
  return new AIExecutionError('AI execution service request failed.', {
    status: 503,
    code: 'AI_PLATFORM_REQUEST_FAILED',
  });
}

function createRemoteAIExecutionAdapter({
  baseUrl,
  apiKey,
  httpClient = axios,
  timeoutMs = DEFAULT_NETWORK_TIMEOUT_MS,
  env = process.env,
  logger = console,
} = {}) {
  const normalizedBaseUrl = typeof baseUrl === 'string'
    ? baseUrl.trim().replace(/\/+$/, '')
    : '';
  const configuredTimeoutMs = positiveInteger(timeoutMs, DEFAULT_NETWORK_TIMEOUT_MS);

  function isConfigured() {
    if (!normalizedBaseUrl || typeof apiKey !== 'string' || !apiKey.trim()) {
      return false;
    }
    if (env.NODE_ENV === 'production') {
      try {
        return new URL(normalizedBaseUrl).protocol === 'https:';
      } catch {
        return false;
      }
    }
    return true;
  }

  async function generate(request) {
    if (!isConfigured()) {
      throw new AIExecutionError('AI execution service is not configured.', {
        status: 503,
        code: 'AI_PLATFORM_NOT_CONFIGURED',
      });
    }

    try {
      const response = await httpClient.post(
        `${normalizedBaseUrl}/v1/execute`,
        request,
        {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          timeout: configuredTimeoutMs,
        },
      );
      return normalizeRemoteResponse(response?.data);
    } catch (error) {
      if (error instanceof AIExecutionError) {
        throw error;
      }
      if (!error?.response) {
        logger.warn('[aiExecution] AI Platform connection failed', {
          code: typeof error?.code === 'string' ? error.code : 'UNKNOWN',
          timeoutMs: configuredTimeoutMs,
        });
      }
      throw normalizeRemoteError(error);
    }
  }

  return {
    generate,
    isConfigured,
  };
}

module.exports = {
  createRemoteAIExecutionAdapter,
  normalizeRemoteError,
  normalizeRemoteResponse,
};
