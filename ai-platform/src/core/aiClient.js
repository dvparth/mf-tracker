const { validateRequest } = require('./requestValidator');
const { validateProviderModel } = require('../config/providerConfig');
const { createProviderAdapter } = require('../providers/providerFactory');

function createAIClient({
  env = process.env,
  fetchImpl = global.fetch,
} = {}) {
  async function generate(request) {
    validateRequest(request);
    const config = validateProviderModel(request.provider, undefined, env);
    const adapter = createProviderAdapter(request.provider, { env, fetchImpl });
    return adapter.generate({
      ...request,
      model: config.defaultModel,
    });
  }

  function isConfigured(provider) {
    const config = validateProviderModel(provider, env.GROQ_MODEL || 'openai/gpt-oss-20b', env);
    return config.apiKeys.length > 0;
  }

  return {
    generate,
    isConfigured,
  };
}

module.exports = {
  createAIClient,
};
