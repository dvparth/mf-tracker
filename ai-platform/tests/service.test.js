const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const AIPlatformError = require('../src/errors/AIPlatformError');
const { createApp } = require('../src/http/createApp');
const { createConsumerAuthenticator } = require('../src/auth/consumerAuth');

function env(overrides = {}) {
  return {
    NODE_ENV: 'test',
    AI_PLATFORM_CONSUMER_KEYS: JSON.stringify({
      'consumer-a': ['consumer-a-key'],
      'consumer-b': ['consumer-b-key'],
    }),
    AI_PLATFORM_REQUEST_BODY_LIMIT: '10kb',
    AI_PLATFORM_RATE_LIMIT_MAX: '100',
    AI_PLATFORM_RATE_LIMIT_WINDOW_MS: '60000',
    AI_PLATFORM_EXECUTION_TIMEOUT_MS: '100',
    ...overrides,
  };
}

function baseRequest() {
  return {
    provider: 'groq',
    model: 'test-model',
    messages: [
      { role: 'system', content: 'System prompt' },
      { role: 'user', content: 'User prompt' },
    ],
    options: {
      temperature: 0.2,
      maxTokens: 1800,
      responseFormat: 'json',
    },
  };
}

function createTestApp(client, overrides = {}) {
  return createApp({
    env: env(overrides),
    client,
  });
}

test('health endpoint is public and does not expose configuration', async () => {
  const app = createTestApp({
    generate: async () => {
      throw new Error('should not execute');
    },
  });

  const response = await request(app).get('/health');

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, {
    status: 'ok',
    service: 'ai-execution-platform',
    version: '1.0.0',
  });
});

test('production health endpoint requires HTTPS', async () => {
  const app = createTestApp({
    generate: async () => ({ reply: 'ok', model: 'test', provider: 'groq' }),
  }, {
    NODE_ENV: 'production',
  });

  const insecure = await request(app).get('/health');
  const secure = await request(app)
    .get('/health')
    .set('X-Forwarded-Proto', 'https');

  assert.equal(insecure.status, 403);
  assert.equal(insecure.body.error.code, 'HTTPS_REQUIRED');
  assert.equal(secure.status, 200);
});

test('consumer keys identify different consumers independently', () => {
  const authenticator = createConsumerAuthenticator({ env: env() });

  assert.deepEqual(authenticator.authenticateConsumer('Bearer consumer-a-key'), {
    consumer: 'consumer-a',
  });
  assert.deepEqual(authenticator.authenticateConsumer('Bearer consumer-b-key'), {
    consumer: 'consumer-b',
  });
});

test('missing and invalid consumer keys are rejected', async () => {
  const app = createTestApp({
    generate: async () => ({ reply: 'ok', model: 'test', provider: 'groq' }),
  });

  const missing = await request(app).post('/v1/execute').send(baseRequest());
  const invalid = await request(app)
    .post('/v1/execute')
    .set('Authorization', 'Bearer invalid')
    .send(baseRequest());

  assert.equal(missing.status, 401);
  assert.equal(missing.body.error.code, 'UNAUTHORIZED');
  assert.equal(invalid.status, 401);
  assert.equal(invalid.body.error.code, 'UNAUTHORIZED');
});

test('invalid requests are rejected before execution', async () => {
  let executed = false;
  const app = createTestApp({
    generate: async () => {
      executed = true;
      return {};
    },
  });

  const response = await request(app)
    .post('/v1/execute')
    .set('Authorization', 'Bearer consumer-a-key')
    .send({ ...baseRequest(), messages: [] });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'INVALID_REQUEST');
  assert.equal(executed, false);
});

test('complete messages are passed unchanged and normalized response is returned', async () => {
  let capturedRequest;
  const app = createTestApp({
    generate: async (requestBody) => {
      capturedRequest = requestBody;
      return {
        reply: 'normalized reply',
        model: 'provider-model',
        provider: 'groq',
      };
    },
  });
  const payload = baseRequest();

  const response = await request(app)
    .post('/v1/execute')
    .set('Authorization', 'Bearer consumer-a-key')
    .send(payload);

  assert.equal(response.status, 200);
  assert.deepEqual(capturedRequest, payload);
  assert.deepEqual(response.body, {
    reply: 'normalized reply',
    model: 'provider-model',
    provider: 'groq',
  });
});

test('provider failures return safe error responses', async () => {
  const app = createTestApp({
    generate: async () => {
      throw new AIPlatformError('AI provider request failed.', {
        status: 502,
        code: 'PROVIDER_FAILURE',
      });
    },
  });

  const response = await request(app)
    .post('/v1/execute')
    .set('Authorization', 'Bearer consumer-a-key')
    .send(baseRequest());

  assert.equal(response.status, 502);
  assert.equal(response.body.error.code, 'PROVIDER_FAILURE');
  assert.equal(response.body.error.message, 'AI provider request failed.');
  assert.equal(JSON.stringify(response.body).includes('private'), false);
});

test('request-size limit is enforced', async () => {
  const app = createTestApp({
    generate: async () => ({ reply: 'ok', model: 'test', provider: 'groq' }),
  }, {
    AI_PLATFORM_REQUEST_BODY_LIMIT: '100b',
  });

  const response = await request(app)
    .post('/v1/execute')
    .set('Authorization', 'Bearer consumer-a-key')
    .send({
      ...baseRequest(),
      messages: [{ role: 'user', content: 'x'.repeat(200) }],
    });

  assert.equal(response.status, 413);
  assert.equal(response.body.error.code, 'REQUEST_TOO_LARGE');
});

test('rate limit is enforced per authenticated consumer', async () => {
  const app = createTestApp({
    generate: async () => ({ reply: 'ok', model: 'test', provider: 'groq' }),
  }, {
    AI_PLATFORM_RATE_LIMIT_MAX: '1',
  });

  const first = await request(app)
    .post('/v1/execute')
    .set('Authorization', 'Bearer consumer-a-key')
    .send(baseRequest());
  const second = await request(app)
    .post('/v1/execute')
    .set('Authorization', 'Bearer consumer-a-key')
    .send(baseRequest());
  const otherConsumer = await request(app)
    .post('/v1/execute')
    .set('Authorization', 'Bearer consumer-b-key')
    .send(baseRequest());

  assert.equal(first.status, 200);
  assert.equal(second.status, 429);
  assert.equal(second.body.error.code, 'RATE_LIMITED');
  assert.equal(otherConsumer.status, 200);
});

test('execution timeout is handled', async () => {
  const app = createTestApp({
    generate: async () => new Promise(() => {}),
  }, {
    AI_PLATFORM_EXECUTION_TIMEOUT_MS: '5',
  });

  const response = await request(app)
    .post('/v1/execute')
    .set('Authorization', 'Bearer consumer-a-key')
    .send(baseRequest());

  assert.equal(response.status, 504);
  assert.equal(response.body.error.code, 'EXECUTION_TIMEOUT');
});
