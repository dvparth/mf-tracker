const AIPlatformError = require('../../errors/AIPlatformError');
const { normalizeProviderResponse } = require('../../core/responseNormalizer');

function getRetryAfterSeconds(message, retryAfterHeader) {
  const headerSeconds = Number(retryAfterHeader);
  if (Number.isFinite(headerSeconds) && headerSeconds > 0) {
    return Math.min(3600, Math.ceil(headerSeconds));
  }
  if (retryAfterHeader) {
    const headerDate = Date.parse(retryAfterHeader);
    if (Number.isFinite(headerDate)) {
      return Math.min(3600, Math.max(1, Math.ceil((headerDate - Date.now()) / 1000)));
    }
  }
  const match = String(message || '').match(/try again in\s+(\d+(?:\.\d+)?)\s*(?:s|sec(?:ond)?s?)/i);
  return match ? Math.min(3600, Math.max(1, Math.ceil(Number(match[1])))) : null;
}

function createGroqAdapter({ config, fetchImpl = global.fetch }) {
  async function fetchCompletion(apiKey, body, signal) {    
    return fetchImpl(config.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });
  }

  async function executeRequest(apiKey, requestBody, jsonModeRequested) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
    let response;
    let text;
    try {
      try {
        const initialRequestBody = jsonModeRequested
          ? {
            ...requestBody,
            response_format: { type: 'json_object' },
          }
          : requestBody;
        response = await fetchCompletion(apiKey, initialRequestBody, controller.signal);
        text = await response.text();
        if (
          jsonModeRequested
          && response.status === 400
          && /failed to validate json/i.test(text)
        ) {
          response = await fetchCompletion(apiKey, requestBody, controller.signal);
          text = await response.text();
        }
      } catch {
        if (!controller.signal.aborted) {
          throw new AIPlatformError('AI provider request failed.', {
            status: 502,
            code: 'PROVIDER_FAILURE',
          });
        }
        throw new AIPlatformError('AI provider request timed out.', {
          status: 504,
          code: 'PROVIDER_TIMEOUT',
        });
      }

      if (Buffer.byteLength(text, 'utf8') > config.maxResponseBytes) {
        throw new AIPlatformError('AI provider response exceeded the allowed size.', {
          status: 502,
          code: 'PROVIDER_RESPONSE_TOO_LARGE',
        });
      }
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw new AIPlatformError(`AI provider returned an invalid response (${response.status}).`, {
          status: 502,
          code: 'MALFORMED_PROVIDER_RESPONSE',
        });
      }
      if (!response.ok) {
        const providerMessage = data?.error?.message || data?.message || '';
        const status = response.status === 429
          ? 429
          : response.status >= 400 && response.status < 500
            ? 502
            : response.status;
        const retryAfterSeconds = response.status === 429
          ? getRetryAfterSeconds(providerMessage, response.headers?.get?.('retry-after'))
          : null;
        throw new AIPlatformError(`AI provider request failed (${response.status}).`, {
          status,
          code: response.status === 429 ? 'PROVIDER_RATE_LIMITED' : 'PROVIDER_REQUEST_FAILED',
          retryAfterSeconds,
        });
      }
      return normalizeProviderResponse(data, {
        provider: 'groq',
        requestedModel: requestBody.model,
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  async function generate(request) {
    if (config.apiKeys.length === 0) {
      throw new AIPlatformError('An AI provider credential is required.', {
        status: 503,
        code: 'MISSING_CREDENTIAL',
      });
    }

    const requestBody = {
      model: request.model,
      messages: request.messages,
      max_completion_tokens: request.options?.maxTokens ?? 1800,
      temperature: request.options?.temperature ?? 0.2,
    };
    const jsonModeRequested = request.options?.responseFormat === 'json';
    let lastError;
    for (const apiKey of config.apiKeys) {
      try {
        return await executeRequest(apiKey, requestBody, jsonModeRequested);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }

  return {
    generate,
  };
}

module.exports = createGroqAdapter;
