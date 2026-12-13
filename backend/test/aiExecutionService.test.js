const test = require('node:test');
const assert = require('node:assert/strict');
const { createAIExecutionService } = require('../services/aiExecutionService');
const { createRemoteAIExecutionAdapter } = require('../adapters/remoteAIExecutionAdapter');
const { AIPlatformError } = require('../../ai-platform');

test('local execution passes consumer-generated messages to the AI Platform unchanged', async () => {
  let capturedRequest;
  const client = {
    isConfigured: () => true,
    generate: async (request) => {
      capturedRequest = request;
      return { reply: '{"summary":"ok","cards":[]}', model: 'test-model', provider: 'groq' };
    },
  };
  const service = createAIExecutionService({
    mode: 'local',
    client,
    env: { GROQ_MODEL: 'test-model' },
  });
  const systemPrompt = 'Consumer-owned system prompt';
  const prompt = 'Consumer-owned user prompt';

  const result = await service.generatePortfolioInsight({ systemPrompt, prompt });

  assert.equal(result.reply, '{"summary":"ok","cards":[]}');
  assert.deepEqual(capturedRequest.messages, [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: prompt },
  ]);
  assert.equal(capturedRequest.provider, 'groq');
  assert.deepEqual(capturedRequest.options, {
    temperature: 0.2,
    maxTokens: 1800,
    responseFormat: 'json',
  });
});

test('local execution exposes provider configuration through the platform', () => {
  const service = createAIExecutionService({
    mode: 'local',
    client: { isConfigured: () => true },
  });
  assert.equal(service.isConfigured(), true);
});

test('remote mode sends complete messages with Bearer authentication', async () => {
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
    mode: 'remote',
    remoteClient,
  });

  const result = await service.generatePortfolioInsight({
    systemPrompt: 'Consumer-owned system prompt',
    prompt: 'Consumer-owned user prompt',
  });

  assert.equal(captured.url, 'https://ai.example.test/v1/execute');
  assert.equal(captured.options.headers.Authorization, 'Bearer consumer-secret');
  assert.equal(captured.options.timeout, 1234);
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
    mode: 'remote',
    remoteClient,
  });

  await assert.rejects(service.generatePortfolioInsight({
    systemPrompt: 'system',
    prompt: 'prompt',
  }), (error) => (
    error instanceof AIPlatformError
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
    mode: 'remote',
    remoteClient,
  });

  await assert.rejects(service.generatePortfolioInsight({
    systemPrompt: 'system',
    prompt: 'prompt',
  }), (error) => (
    error instanceof AIPlatformError
    && error.status === 504
    && error.code === 'AI_PLATFORM_TIMEOUT'
  ));
});

test('remote failure does not trigger local execution', async () => {
  let localCalled = false;
  const remoteClient = createRemoteAIExecutionAdapter({
    baseUrl: 'https://ai.example.test',
    apiKey: 'consumer-secret',
    httpClient: {
      post: async () => {
        const error = new Error('network detail');
        throw error;
      },
    },
  });
  const service = createAIExecutionService({
    mode: 'remote',
    remoteClient,
    client: {
      generate: async () => {
        localCalled = true;
        return {};
      },
    },
  });

  await assert.rejects(service.generatePortfolioInsight({
    systemPrompt: 'system',
    prompt: 'prompt',
  }), (error) => error.code === 'AI_PLATFORM_REQUEST_FAILED');
  assert.equal(localCalled, false);
});
