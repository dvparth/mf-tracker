const { getProviderConfig } = require('../config/providerConfig');
const createGroqAdapter = require('./groq/groqAdapter');

function createProviderAdapter(provider, {
  env,
  fetchImpl,
}) {
  const config = getProviderConfig(provider, env);
  if (provider === 'groq') {
    return createGroqAdapter({ config, fetchImpl });
  }
  throw new Error('Provider adapter unavailable.');
}

module.exports = {
  createProviderAdapter,
};
