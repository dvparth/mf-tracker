const test = require('node:test');
const assert = require('node:assert/strict');
const { createAIClient, AIPlatformError } = require('../src');

function jsonResponse(status, payload, headers = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get: (name) => headers[name.toLowerCase()] || null,
    },
    text: async () => JSON.stringify(payload),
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

function env(overrides = {}) {
  return {
    GROQ_API_KEY: 'test-key',
    GROQ_MODEL: 'test-model',
    GROQ_ALLOWED_MODELS: 'test-model',
    ...overrides,
  };
}

test('request validation rejects malformed messages and unsupported roles', async () => {
  const client = createAIClient({ env: env(), fetchImpl: async () => {} });
  await assert.rejects(client.generate({
    ...baseRequest(),
    messages: [{ role: 'developer', content: 'No' }],
  }), (error) => error instanceof AIPlatformError && error.code === 'INVALID_REQUEST');
  await assert.rejects(client.generate({
    ...baseRequest(),
    messages: [{ role: 'user', content: '' }],
  }), (error) => error instanceof AIPlatformError && error.code === 'INVALID_REQUEST');
});

test('request validation rejects unsupported providers, models, and generation options', async () => {
  const client = createAIClient({ env: env(), fetchImpl: async () => {} });
  await assert.rejects(client.generate({ ...baseRequest(), provider: 'other' }), (error) => (
    error.code === 'UNSUPPORTED_PROVIDER'
  ));
  await assert.rejects(client.generate({ ...baseRequest(), model: 'other-model' }), (error) => (
    error.code === 'UNSUPPORTED_MODEL'
  ));
  await assert.rejects(client.generate({
    ...baseRequest(),
    options: { responseFormat: 'text' },
  }), (error) => error.code === 'INVALID_REQUEST');
  await assert.rejects(client.generate({
    ...baseRequest(),
    options: { maxTokens: 0 },
  }), (error) => error.code === 'INVALID_REQUEST');
});

test('missing credentials are reported safely', async () => {
  const client = createAIClient({ env: env({ GROQ_API_KEY: undefined }), fetchImpl: async () => {} });
  await assert.rejects(client.generate(baseRequest()), (error) => (
    error.code === 'MISSING_CREDENTIAL' && error.status === 503
  ));
});

test('Groq fallback and JSON validation retry preserve messages unchanged', async () => {
  const calls = [];
  const client = createAIClient({
    env: env({ GROQ_API_KEY: 'primary-secret', GROQ_API_KEY_ALTERNATE: 'alternate-secret' }),
    fetchImpl: async (_url, options) => {
      calls.push({
        authorization: options.headers.Authorization,
        body: JSON.parse(options.body),
      });
      if (calls.length === 1) {
        return jsonResponse(401, { error: { message: 'Invalid key.' } });
      }
      if (calls.length === 2) {
        return jsonResponse(400, { error: { message: 'Failed to validate JSON.' } });
      }
      return jsonResponse(200, {
        model: 'test-model',
        choices: [{ message: { content: '{"answer":"ok"}' } }],
      });
    },
  });
  const request = baseRequest();
  const result = await client.generate(request);

  assert.equal(result.reply, '{"answer":"ok"}');
  assert.deepEqual(calls[1].body.messages, request.messages);
  assert.deepEqual(calls[2].body.messages, request.messages);
  assert.deepEqual(calls[1].authorization, 'Bearer alternate-secret');
  assert.deepEqual(calls[2].authorization, 'Bearer alternate-secret');
  assert.deepEqual(calls[2].body.response_format, undefined);
});

test('provider timeout is normalized', async () => {
  const client = createAIClient({
    env: env({ GROQ_TIMEOUT_MS: '1' }),
    fetchImpl: async (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('aborted')));
    }),
  });
  await assert.rejects(client.generate(baseRequest()), (error) => (
    error.code === 'PROVIDER_TIMEOUT' && error.status === 504
  ));
});

test('provider network failures are normalized', async () => {
  const client = createAIClient({
    env: env(),
    fetchImpl: async () => {
      throw new Error('network detail');
    },
  });
  await assert.rejects(client.generate(baseRequest()), (error) => (
    error.code === 'PROVIDER_FAILURE'
    && error.status === 502
    && !error.message.includes('network detail')
  ));
});

test('malformed provider responses and failures are normalized safely', async () => {
  const malformed = createAIClient({
    env: env(),
    fetchImpl: async () => ({
      status: 200,
      ok: true,
      text: async () => 'not-json',
    }),
  });
  await assert.rejects(malformed.generate(baseRequest()), (error) => (
    error.code === 'MALFORMED_PROVIDER_RESPONSE'
  ));

  const failed = createAIClient({
    env: env(),
    fetchImpl: async () => jsonResponse(400, {
      error: { message: 'private provider detail' },
    }),
  });
  await assert.rejects(failed.generate(baseRequest()), (error) => (
    error.code === 'PROVIDER_REQUEST_FAILED'
    && error.status === 502
    && !error.message.includes('private provider detail')
  ));
});

test('response normalization returns generic provider metadata', async () => {
  const client = createAIClient({
    env: env(),
    fetchImpl: async () => jsonResponse(200, {
      model: 'provider-model',
      choices: [{ message: { content: '  response  ' } }],
    }),
  });
  const result = await client.generate(baseRequest());
  assert.deepEqual(result, {
    reply: '  response  ',
    model: 'provider-model',
    provider: 'groq',
  });
});

test('provider errors never expose credentials in messages', async () => {
  const secret = 'very-secret-key';
  const client = createAIClient({
    env: env({ GROQ_API_KEY: secret }),
    fetchImpl: async () => jsonResponse(401, {
      error: { message: `credential ${secret}` },
    }),
  });
  await assert.rejects(client.generate(baseRequest()), (error) => (
    !error.message.includes(secret)
  ));
});
