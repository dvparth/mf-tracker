const test = require('node:test');
const assert = require('node:assert/strict');
const { createAIExecutionService } = require('../services/aiExecutionService');
const { createRemoteAIExecutionAdapter } = require('../adapters/remoteAIExecutionAdapter');
const AIExecutionError = require('../errors/AIExecutionError');

test('remote execution sends complete messages with Bearer authentication', async () => {
  let captured;
  const remoteClient = createRemoteAIExecutionAdapter({
    baseUrl: 'https://ai.example.test/',
    apiKey: 'consumer-secret',
    timeoutMs: 1234,
    httpClient: {
      post: async (url, body, options) => {
        captured = { url, body, options };
        return {
          data: {
            reply: '{"summary":"remote","cards":[]}',
            model: 'remote-model',
            provider: 'groq',
          },
        };
      },
    },
  });
  const service = createAIExecutionService({
    remoteClient,
  });

  const result = await service.generatePortfolioInsight({
    systemPrompt: 'Consumer-owned system prompt',
    prompt: 'Consumer-owned user prompt',
  });

  assert.equal(captured.url, 'https://ai.example.test/v1/execute');
  assert.equal(captured.options.headers.Authorization, 'Bearer consumer-secret');
  assert.equal(captured.options.timeout, 1234);
  assert.equal(service.isConfigured(), true);
  assert.equal(Object.prototype.hasOwnProperty.call(captured.body, 'model'), false);
  assert.deepEqual(captured.body.messages, [
    { role: 'system', content: 'Consumer-owned system prompt' },
    { role: 'user', content: 'Consumer-owned user prompt' },
  ]);
  assert.deepEqual(captured.body.options, {
    temperature: 0.2,
    maxTokens: 1800,
    responseFormat: 'json',
  });
  assert.deepEqual(result, {
    reply: '{"summary":"remote","cards":[]}',
    model: 'remote-model',
    provider: 'groq',
  });
});

test('remote authentication failures are propagated safely', async () => {
  const remoteClient = createRemoteAIExecutionAdapter({
    baseUrl: 'https://ai.example.test',
    apiKey: 'consumer-secret',
    httpClient: {
      post: async () => {
        const error = new Error('private request detail');
        error.response = {
          status: 401,
          data: { error: { message: 'private credential detail' } },
        };
        throw error;
      },
    },
  });
  const service = createAIExecutionService({
    remoteClient,
  });

  await assert.rejects(service.generatePortfolioInsight({
    systemPrompt: 'system',
    prompt: 'prompt',
  }), (error) => (
    error instanceof AIExecutionError
    && error.status === 401
    && error.code === 'AI_PLATFORM_AUTH_FAILED'
    && !error.message.includes('consumer-secret')
    && !error.message.includes('private')
  ));
});

test('remote timeout is normalized', async () => {
  const remoteClient = createRemoteAIExecutionAdapter({
    baseUrl: 'https://ai.example.test',
    apiKey: 'consumer-secret',
    httpClient: {
      post: async () => {
        const error = new Error('timeout detail');
        error.code = 'ETIMEDOUT';
        throw error;
      },
    },
  });
  const service = createAIExecutionService({
    remoteClient,
  });

  await assert.rejects(service.generatePortfolioInsight({
    systemPrompt: 'system',
    prompt: 'prompt',
  }), (error) => (
    error instanceof AIExecutionError
    && error.status === 504
    && error.code === 'AI_PLATFORM_TIMEOUT'
  ));
});

test('remote failure is propagated as service unavailable', async () => {
  let loggedDetails;
  const remoteClient = createRemoteAIExecutionAdapter({
    baseUrl: 'https://ai.example.test',
    apiKey: 'consumer-secret',
    httpClient: {
      post: async () => {
        const error = new Error('private network detail');
        error.code = 'ECONNREFUSED';
        throw error;
      },
    },
    logger: {
      warn: (_message, details) => {
        loggedDetails = details;
      },
    },
  });
  const service = createAIExecutionService({
    remoteClient,
  });

  await assert.rejects(service.generatePortfolioInsight({
    systemPrompt: 'system',
    prompt: 'prompt',
  }), (error) => (
    error.code === 'AI_PLATFORM_REQUEST_FAILED'
    && error.status === 503
  ));
  assert.deepEqual(loggedDetails, {
    code: 'ECONNREFUSED',
    timeoutMs: 30000,
    aiApiUrl: 'https://ai.example.test/v1/execute',
  });
});
