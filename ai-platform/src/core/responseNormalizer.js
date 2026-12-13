const AIPlatformError = require('../errors/AIPlatformError');

function normalizeProviderResponse(data, {
  provider,
  requestedModel,
}) {
  const reply = data?.choices?.[0]?.message?.content;
  if (typeof reply !== 'string' || !reply.trim()) {
    const finishReason = data?.choices?.[0]?.finish_reason || 'unknown';
    throw new AIPlatformError(
      `AI provider returned no text output (finish reason: ${finishReason}).`,
      { status: 502, code: 'EMPTY_PROVIDER_RESPONSE' },
    );
  }
  return {
    reply,
    model: data?.model || requestedModel,
    provider,
  };
}

module.exports = {
  normalizeProviderResponse,
};
