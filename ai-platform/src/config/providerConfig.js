const AIPlatformError = require('../errors/AIPlatformError');

const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-20b';

function parseCsv(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function getProviderConfig(provider, env = process.env) {
  if (provider !== 'groq') {
    throw new AIPlatformError('Unsupported AI provider.', {
      status: 400,
      code: 'UNSUPPORTED_PROVIDER',
    });
  }

  const model = env.GROQ_MODEL || DEFAULT_GROQ_MODEL;
  const allowedModels = parseCsv(env.GROQ_ALLOWED_MODELS);
  const configuredModels = allowedModels.length > 0 ? allowedModels : [model];
  return {
    provider: 'groq',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    apiKeys: [
      env.GROQ_API_KEY,
      env.GROQ_API_KEY_ALTERNATE,
    ].filter((apiKey, index, keys) => (
      apiKey && keys.indexOf(apiKey) === index
    )),
    defaultModel: model,
    allowedModels: configuredModels,
    timeoutMs: Number(env.GROQ_TIMEOUT_MS) || 30_000,
    maxResponseBytes: Number(env.GROQ_MAX_RESPONSE_BYTES) || 250_000,
  };
}

function validateProviderModel(provider, model, env) {
  const config = getProviderConfig(provider, env);
  const selectedModel = model === undefined ? config.defaultModel : model;
  if (!config.allowedModels.includes(selectedModel)) {
    throw new AIPlatformError('Unsupported AI model.', {
      status: 400,
      code: 'UNSUPPORTED_MODEL',
    });
  }
  return config;
}

module.exports = {
  getProviderConfig,
  validateProviderModel,
};
