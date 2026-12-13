const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');

const portfolioContextService = require('../services/portfolioContextService');
const { defaultAIExecutionService } = require('../services/aiExecutionService');
const AIExecutionError = require('../errors/AIExecutionError');

portfolioContextService.buildEnrichedPortfolioContext = async () => ({
  facts: {
    asOfDate: null,
    totals: {},
  },
  marketContext: {
    included: false,
    indices: [],
    providerStatuses: [],
    sources: [],
  },
  marketNews: {
    included: false,
    articles: [],
    providerStatuses: [],
  },
  freshness: {
    portfolio: { status: 'unavailable' },
    market: { status: 'unavailable' },
    news: { status: 'unavailable' },
  },
  dataAvailability: {},
  contextNotes: [],
});

const portfolioInsightRoute = require('../routes/portfolioInsight');

test('portfolio insight route keeps the existing workflow with mocked AI execution', async () => {
  const originalIsConfigured = defaultAIExecutionService.isConfigured;
  const originalGenerate = defaultAIExecutionService.generatePortfolioInsight;
  const originalConsoleError = console.error;
  let loggedFailure;
  let capturedPrompts;
  defaultAIExecutionService.isConfigured = () => true;
  defaultAIExecutionService.generatePortfolioInsight = async ({ prompt, systemPrompt }) => {
    capturedPrompts = { prompt, systemPrompt };
    return {
      reply: JSON.stringify({ summary: 'AI summary', cards: [] }),
      provider: 'groq',
      model: 'test-model',
    };
  };

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: 'integration-user' };
    next();
  });
  app.use('/api/portfolioInsight', portfolioInsightRoute);

  try {
    console.error = (message, details) => {
      loggedFailure = { message, details };
    };
    const response = await request(app)
      .post('/api/portfolioInsight')
      .send({
        portfolio: {
          portfolio: {
            currentValue: 100,
            investedAmount: 100,
            totalProfitLoss: 0,
            oneDayChange: 0,
            oneDayChangePct: 0,
            latestDate: '2026-12-12',
          },
          schemes: [{
            scheme_code: 123,
            scheme_name: 'Test Fund',
            principal: 100,
            unit: 1,
          }],
        },
      })
      .expect(200);

    assert.equal(response.body.provider, 'portfolio-rules');
    assert.equal(response.body.model, 'deterministic-fallback');
    assert.equal(typeof response.body.summary, 'string');
    assert.ok(Array.isArray(response.body.cards));
    assert.match(capturedPrompts.prompt, /Portfolio context JSON/i);
    assert.match(capturedPrompts.systemPrompt, /financial analyst specializing in Indian mutual funds/i);

    defaultAIExecutionService.generatePortfolioInsight = async () => {
      throw new AIExecutionError('AI execution service request failed.', {
        status: 503,
        code: 'AI_PLATFORM_REQUEST_FAILED',
        url: 'https://ai.example.test/v1/execute',
      });
    };

    const unavailableResponse = await request(app)
      .post('/api/portfolioInsight')
      .send({
        refresh: true,
        portfolio: {
          portfolio: {
            currentValue: 100,
            investedAmount: 100,
            totalProfitLoss: 0,
            oneDayChange: 0,
            oneDayChangePct: 0,
            latestDate: '2026-12-12',
          },
          schemes: [{
            scheme_code: 123,
            scheme_name: 'Test Fund',
            principal: 100,
            unit: 1,
          }],
        },
      });

    assert.equal(unavailableResponse.status, 503);
    assert.equal(unavailableResponse.body.error, 'Unable to generate portfolio insight.');
    assert.equal(
      unavailableResponse.body.message,
      'AI insights are temporarily busy. Please try again in a moment.',
    );
    assert.equal(
      JSON.stringify(unavailableResponse.body).includes('AI_PLATFORM_REQUEST_FAILED'),
      false,
    );
    assert.equal(loggedFailure.message, '[portfolioInsight] failure');
    assert.equal(loggedFailure.details.code, 'AI_PLATFORM_REQUEST_FAILED');
    assert.equal(loggedFailure.details.status, 503);
    assert.equal(loggedFailure.details.method, 'POST');
    assert.equal(loggedFailure.details.path, '/api/portfolioInsight');
    assert.match(loggedFailure.details.url, /^http:\/\/[^/]+\/api\/portfolioInsight$/);
    assert.equal(loggedFailure.details.aiApiUrl, 'https://ai.example.test/v1/execute');
  } finally {
    console.error = originalConsoleError;
    defaultAIExecutionService.isConfigured = originalIsConfigured;
    defaultAIExecutionService.generatePortfolioInsight = originalGenerate;
  }
});
