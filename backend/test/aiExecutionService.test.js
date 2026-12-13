const test = require('node:test');
const assert = require('node:assert/strict');
const { createAIExecutionService } = require('../services/aiExecutionService');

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
  assert.equal(capturedRequest.model, 'test-model');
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
