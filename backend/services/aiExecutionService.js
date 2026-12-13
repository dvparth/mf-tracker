const { createAIClient } = require('../../ai-platform');

const DEFAULT_MODEL = 'openai/gpt-oss-20b';
const DEFAULT_MAX_TOKENS = 1800;

function createAIExecutionService({
  mode = process.env.AI_EXECUTION_MODE || 'local',
  client = createAIClient(),
  env = process.env,
} = {}) {
  if (mode !== 'local') {
    throw new Error(`Unsupported AI execution mode: ${mode}`);
  }

  function isConfigured() {
    return client.isConfigured('groq');
  }

  async function generatePortfolioInsight({ systemPrompt, prompt }) {
    return client.generate({
      provider: 'groq',
      model: env.GROQ_MODEL || DEFAULT_MODEL,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt },
      ],
      options: {
        temperature: 0.2,
        maxTokens: DEFAULT_MAX_TOKENS,
        responseFormat: 'json',
      },
      metadata: {
        application: 'mf-tracker',
        operation: 'portfolio-insight',
      },
    });
  }

  return {
    isConfigured,
    generatePortfolioInsight,
  };
}

const defaultAIExecutionService = createAIExecutionService();

module.exports = {
  createAIExecutionService,
  defaultAIExecutionService,
};
