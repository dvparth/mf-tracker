const { createAIClient } = require('../../ai-platform');
const { createRemoteAIExecutionAdapter } = require('../adapters/remoteAIExecutionAdapter');

const DEFAULT_MAX_TOKENS = 1800;

function createAIExecutionService({
  mode = process.env.AI_EXECUTION_MODE || 'local',
  client,
  remoteClient,
  env = process.env,
} = {}) {
  if (mode !== 'local' && mode !== 'remote') {
    throw new Error(`Unsupported AI execution mode: ${mode}`);
  }

  const executionClient = mode === 'local'
    ? (client || createAIClient({ env }))
    : (remoteClient || createRemoteAIExecutionAdapter({
      baseUrl: env.AI_PLATFORM_BASE_URL,
      apiKey: env.AI_PLATFORM_API_KEY,
      timeoutMs: env.AI_PLATFORM_NETWORK_TIMEOUT_MS,
      env,
    }));

  function isConfigured() {
    return mode === 'local'
      ? executionClient.isConfigured('groq')
      : executionClient.isConfigured();
  }

  async function generatePortfolioInsight({ systemPrompt, prompt }) {
    return executionClient.generate({
      provider: 'groq',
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
