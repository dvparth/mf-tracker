const test = require('node:test');
const assert = require('node:assert/strict');
const { createAIClient, AIPlatformError } = require('../src');

function jsonResponse(status, payload, headers = {}) {
  return rawResponse(status, JSON.stringify(payload), headers);
}

function rawResponse(status, text, headers = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get: (name) => headers[name.toLowerCase()] || null,
    },
    text: async () => text,
  };
}

function baseRequest() {
  return {
    provider: 'groq',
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

test('request validation rejects malformed messages', async () => {
  const client = createAIClient({ env: env(), fetchImpl: async () => {} });
  await assert.rejects(client.generate({
    ...baseRequest(),
    messages: [{ role: 'user', content: '' }],
  }), (error) => error instanceof AIPlatformError && error.code === 'INVALID_REQUEST');
});

test('developer messages are rejected by the configured Groq contract', async () => {
  const client = createAIClient({ env: env(), fetchImpl: async () => {} });
  await assert.rejects(client.generate({
    ...baseRequest(),
    messages: [{ role: 'developer', content: 'Developer instruction' }],
  }), (error) => error instanceof AIPlatformError && error.code === 'INVALID_REQUEST');
});

test('request validation rejects unsupported providers and generation options', async () => {
  const client = createAIClient({ env: env(), fetchImpl: async () => {} });
  await assert.rejects(client.generate({ ...baseRequest(), provider: 'other' }), (error) => (
    error.code === 'UNSUPPORTED_PROVIDER'
  ));
  await assert.rejects(client.generate({
    ...baseRequest(),
    options: { responseFormat: 'xml' },
  }), (error) => error.code === 'INVALID_REQUEST');
  await assert.rejects(client.generate({
    ...baseRequest(),
    options: { maxTokens: 0 },
  }), (error) => error.code === 'INVALID_REQUEST');
});

test('supported message roles reach the provider unchanged', async () => {
  let capturedBody;
  const client = createAIClient({
    env: env(),
    fetchImpl: async (_url, options) => {
      capturedBody = JSON.parse(options.body);
      return jsonResponse(200, {
        model: 'test-model',
        choices: [{ message: { content: 'ok' } }],
      });
    },
  });
  const messages = [
    { role: 'system', content: 'System instruction' },
    { role: 'user', content: 'User instruction' },
    { role: 'assistant', content: 'Assistant context' },
    { role: 'user', content: 'Follow-up instruction' },
  ];

  await client.generate({
    ...baseRequest(),
    messages,
  });

  assert.deepEqual(capturedBody.messages, messages);
  assert.equal(capturedBody.model, 'test-model');
});

test('consumer-supplied models are ignored', async () => {
  let capturedBody;
  const client = createAIClient({
    env: env(),
    fetchImpl: async (_url, options) => {
      capturedBody = JSON.parse(options.body);
      return jsonResponse(200, {
        model: 'test-model',
        choices: [{ message: { content: 'ok' } }],
      });
    },
  });

  await client.generate({
    ...baseRequest(),
    model: 'consumer-selected-model',
  });

  assert.equal(capturedBody.model, 'test-model');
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

test('response format is sent only for explicit JSON requests', async () => {
  const bodies = [];
  const client = createAIClient({
    env: env(),
    fetchImpl: async (_url, options) => {
      bodies.push(JSON.parse(options.body));
      return jsonResponse(200, {
        model: 'test-model',
        choices: [{ message: { content: 'ok' } }],
      });
    },
  });

  await client.generate(baseRequest());
  await client.generate({
    ...baseRequest(),
    options: {
      ...baseRequest().options,
      responseFormat: 'text',
    },
  });
  await client.generate({
    ...baseRequest(),
    options: {
      temperature: 0.2,
      maxTokens: 1800,
    },
  });

  assert.deepEqual(bodies[0].response_format, { type: 'json_object' });
  assert.equal(Object.prototype.hasOwnProperty.call(bodies[1], 'response_format'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(bodies[2], 'response_format'), false);
});

test('text requests do not retry JSON validation failures', async () => {
  let requestCount = 0;
  const client = createAIClient({
    env: env(),
    fetchImpl: async () => {
      requestCount += 1;
      return jsonResponse(400, {
        error: { message: 'Failed to validate JSON.' },
      });
    },
  });

  await assert.rejects(client.generate({
    ...baseRequest(),
    options: {
      ...baseRequest().options,
      responseFormat: 'text',
    },
  }), (error) => error.code === 'PROVIDER_REQUEST_FAILED');
  assert.equal(requestCount, 1);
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

test('ASCII responses within the configured byte limit are accepted', async () => {
  const providerText = JSON.stringify({
    model: 'test-model',
    choices: [{ message: { content: 'ok' } }],
  });
  const client = createAIClient({
    env: env({ GROQ_MAX_RESPONSE_BYTES: String(Buffer.byteLength(providerText, 'utf8')) }),
    fetchImpl: async () => rawResponse(200, providerText),
  });
  const result = await client.generate(baseRequest());
  assert.equal(result.reply, 'ok');
});

test('responses exceeding the configured byte limit are rejected', async () => {
  const client = createAIClient({
    env: env({ GROQ_MAX_RESPONSE_BYTES: '10' }),
    fetchImpl: async () => rawResponse(200, 'x'.repeat(11)),
  });
  await assert.rejects(client.generate(baseRequest()), (error) => (
    error.code === 'PROVIDER_RESPONSE_TOO_LARGE'
    && error.status === 502
  ));
});

test('multibyte UTF-8 responses are measured by bytes', async () => {
  const providerText = JSON.stringify({
    model: 'test-model',
    choices: [{ message: { content: 'é' } }],
  });
  assert.equal(providerText.length, Buffer.byteLength(providerText, 'utf8') - 1);
  const client = createAIClient({
    env: env({
      GROQ_MAX_RESPONSE_BYTES: String(Buffer.byteLength(providerText, 'utf8') - 1),
    }),
    fetchImpl: async () => rawResponse(200, providerText),
  });
  await assert.rejects(client.generate(baseRequest()), (error) => (
    error.code === 'PROVIDER_RESPONSE_TOO_LARGE'
  ));
});

test('oversized responses are rejected before JSON parsing', async () => {
  const client = createAIClient({
    env: env({ GROQ_MAX_RESPONSE_BYTES: '1' }),
    fetchImpl: async () => rawResponse(200, 'not-json'),
  });
  await assert.rejects(client.generate(baseRequest()), (error) => (
    error.code === 'PROVIDER_RESPONSE_TOO_LARGE'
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
