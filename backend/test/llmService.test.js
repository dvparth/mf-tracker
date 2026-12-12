const test = require('node:test');
const assert = require('node:assert/strict');
const {
  callGroqModel,
  buildModelContext,
  buildPortfolioPrompt,
  isGroqConfigured,
} = require('../services/llmService');

async function withMockGroq(fetchMock, callback) {
  const originalFetch = global.fetch;
  const originalApiKey = process.env.GROQ_API_KEY;
  const originalAlternateApiKey = process.env.GROQ_API_KEY_ALTERNATE;
  process.env.GROQ_API_KEY = 'test-key';
  delete process.env.GROQ_API_KEY_ALTERNATE;
  global.fetch = fetchMock;
  try {
    await callback();
  } finally {
    global.fetch = originalFetch;
    if (originalApiKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = originalApiKey;
    if (originalAlternateApiKey === undefined) delete process.env.GROQ_API_KEY_ALTERNATE;
    else process.env.GROQ_API_KEY_ALTERNATE = originalAlternateApiKey;
  }
}

function jsonResponse(status, payload, responseHeaders = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get: (name) => responseHeaders[name.toLowerCase()] || null,
    },
    text: async () => JSON.stringify(payload),
  };
}

test('Groq falls back to the alternate API key when the primary key fails', async () => {
  const originalFetch = global.fetch;
  const originalApiKey = process.env.GROQ_API_KEY;
  const originalAlternateApiKey = process.env.GROQ_API_KEY_ALTERNATE;
  const authorizationHeaders = [];

  process.env.GROQ_API_KEY = 'primary-test-key';
  process.env.GROQ_API_KEY_ALTERNATE = 'alternate-test-key';
  global.fetch = async (_url, options) => {
    authorizationHeaders.push(options.headers.Authorization);
    if (authorizationHeaders.length === 1) {
      return jsonResponse(401, { error: { message: 'Invalid API key.' } });
    }
    return jsonResponse(200, {
      model: 'test-model',
      choices: [{ message: { content: '{"summary":"ok","cards":[]}' } }],
    });
  };

  try {
    assert.equal(isGroqConfigured(), true);
    const result = await callGroqModel({ prompt: 'Return valid JSON.' });
    assert.equal(result.reply, '{"summary":"ok","cards":[]}');
    assert.deepEqual(authorizationHeaders, [
      'Bearer primary-test-key',
      'Bearer alternate-test-key',
    ]);
  } finally {
    global.fetch = originalFetch;
    if (originalApiKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = originalApiKey;
    if (originalAlternateApiKey === undefined) delete process.env.GROQ_API_KEY_ALTERNATE;
    else process.env.GROQ_API_KEY_ALTERNATE = originalAlternateApiKey;
  }
});

test('Groq retries JSON-mode validation failures without constrained output mode', async () => {
  const requests = [];
  await withMockGroq(async (_url, options) => {
    requests.push(JSON.parse(options.body));
    if (requests.length === 1) {
      return jsonResponse(400, {
        error: { message: 'Failed to validate JSON. Please adjust your prompt.' },
      });
    }
    return jsonResponse(200, {
      model: 'test-model',
      choices: [{ message: { content: '{"summary":"ok","cards":[]}' } }],
    });
  }, async () => {
    const result = await callGroqModel({ prompt: 'Return valid JSON.' });
    assert.equal(result.reply, '{"summary":"ok","cards":[]}');
    assert.equal(requests.length, 2);
    assert.equal(requests[0].max_completion_tokens, 1800);
    assert.deepEqual(requests[0].response_format, { type: 'json_object' });
    assert.equal(Object.prototype.hasOwnProperty.call(requests[1], 'response_format'), false);
  });
});

test('a failed JSON-mode retry maps provider 400 to a generic upstream error', async () => {
  let requestCount = 0;
  await withMockGroq(async () => {
    requestCount += 1;
    return requestCount === 1
      ? jsonResponse(400, { error: { message: 'Failed to validate JSON.' } })
      : jsonResponse(400, {
        error: {
          message: 'Provider details must not reach the caller.',
          failed_generation: 'invalid output',
        },
      });
  }, async () => {
    await assert.rejects(callGroqModel({ prompt: 'Return valid JSON.' }), (error) => {
      assert.equal(error.status, 502);
      assert.equal(error.message, 'Groq request failed (400).');
      assert.doesNotMatch(error.message, /Provider details/);
      return true;
    });
    assert.equal(requestCount, 2);
  });
});

test('unrelated Groq client errors are not retried and are mapped to 502', async () => {
  let requestCount = 0;
  await withMockGroq(async () => {
    requestCount += 1;
    return jsonResponse(400, { error: { message: 'Invalid API parameter.' } });
  }, async () => {
    await assert.rejects(callGroqModel({ prompt: 'Return valid JSON.' }), (error) => {
      assert.equal(error.status, 502);
      assert.equal(error.message, 'Groq request failed (400).');
      return true;
    });
    assert.equal(requestCount, 1);
  });
});

test('Groq rate limits expose a safe retry delay without provider details', async () => {
  await withMockGroq(async () => jsonResponse(429, {
    error: {
      message: 'TPM limit reached for organization private-org. Try again in 29.535s.',
    },
  }, { 'retry-after': '30' }), async () => {
    await assert.rejects(callGroqModel({ prompt: 'Return valid JSON.' }), (error) => {
      assert.equal(error.status, 429);
      assert.equal(error.retryAfterSeconds, 30);
      assert.equal(error.message, 'Groq request failed (429).');
      assert.doesNotMatch(error.message, /private-org|TPM/);
      return true;
    });
  });
});

test('Groq length finish reason surfaces a bounded-output error', async () => {
  await withMockGroq(async () => jsonResponse(200, {
    choices: [{ message: { content: '' }, finish_reason: 'length' }],
  }), async () => {
    await assert.rejects(callGroqModel({ prompt: 'Return valid JSON.' }), (error) => {
      assert.equal(error.status, 502);
      assert.match(error.message, /finish reason: length/);
      return true;
    });
  });
});

test('portfolio prompt includes only validated macro evidence for possible insights', () => {
  const article = {
    id: 'rbi-policy-1',
    title: 'RBI raises repo rate as inflation concerns persist',
    summary: 'This publisher summary is not included in the model context.',
    sourceName: 'Reserve Bank of India',
    sourceUrl: 'https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=1',
    publishedAt: '2026-12-12T10:00:00.000Z',
    eventType: 'policy-or-economic-data',
    eventLabel: 'Policy or economic data',
    macroSignificance: true,
    relevantTopics: ['RBI monetary policy', 'Inflation'],
    sourceConfidence: 'high',
    sourceReliability: 'official',
  };
  const modelContext = JSON.parse(buildModelContext({
    facts: { totals: { currentValue: 100 } },
    marketNews: { articles: [article] },
  }));
  const prompt = buildPortfolioPrompt({
    facts: { totals: {}, categoryExposure: [], largestHoldings: [] },
    marketNews: { included: true, articles: [article] },
  });
  assert.equal(modelContext.macroEvidence.length, 1);
  assert.equal(modelContext.macroEvidence[0].id, article.id);
  assert.equal(modelContext.macroEvidence[0].macroSignificance, true);
  assert.doesNotMatch(JSON.stringify(modelContext), /publisher summary|sourceUrl/);
  assert.match(prompt, /backend computes market overview/i);
  assert.match(prompt, /macro card is allowed only for a high-confidence, cited development/i);
  assert.match(prompt, /RBI raises repo rate as inflation concerns persist|rbi-policy-1/i);
  assert.doesNotMatch(prompt, /publisher summary/i);
  assert.match(prompt, /Only macroEvidence entries are included/i);
  assert.doesNotMatch(prompt, /"sourceUrl":/);
  assert.match(prompt, /Benchmark comparison is currently unavailable/i);
  assert.match(prompt, /not historical volatility/i);
  assert.match(prompt, /Analyst price targets/i);
  assert.match(prompt, /presence of an item in macroEvidence does not require a card/i);
  assert.match(prompt, /meaningful policy, regulatory, liquidity, inflation, interest-rate, debt-market, mutual-fund-flow, or broad market development/i);
  assert.match(prompt, /investor opinions.*analyst opinions.*celebrity investor views.*asset-price commentary.*commodity commentary.*stock rankings.*return rankings.*listicles/i);
  assert.match(prompt, /at most one card using the strongest supporting evidence/i);
  assert.match(prompt, /Do not populate relatedSchemes for macro cards/i);
  assert.match(prompt, /must be specific, neutral and evidence-based/i);
});
