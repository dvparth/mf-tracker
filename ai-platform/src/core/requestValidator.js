const AIPlatformError = require('../errors/AIPlatformError');

const SUPPORTED_ROLES = new Set(['system', 'user', 'assistant']);
const SUPPORTED_RESPONSE_FORMATS = new Set(['json', 'text']);
const MAX_MESSAGES = 20;
const MAX_MESSAGE_LENGTH = 100_000;
const MAX_REQUEST_LENGTH = 250_000;
const MAX_TEMPERATURE = 2;
const MAX_TOKENS = 32_768;

function invalid(message, code = 'INVALID_REQUEST') {
  throw new AIPlatformError(message, { status: 400, code });
}

function validateRequest(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    invalid('AI request must be an object.');
  }
  if (typeof request.provider !== 'string' || !request.provider.trim()) {
    invalid('A provider identifier is required.');
  }
  if (typeof request.model !== 'string' || !request.model.trim()) {
    invalid('A model identifier is required.');
  }
  if (!Array.isArray(request.messages) || request.messages.length === 0) {
    invalid('Messages must be a non-empty array.');
  }
  if (request.messages.length > MAX_MESSAGES) {
    invalid('Messages exceed the allowed count.');
  }

  let totalLength = 0;
  request.messages.forEach((message, index) => {
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      invalid(`Message ${index} must be an object.`);
    }
    if (!SUPPORTED_ROLES.has(message.role)) {
      invalid(`Message ${index} has an unsupported role.`);
    }
    if (typeof message.content !== 'string' || message.content.length === 0) {
      invalid(`Message ${index} must contain string content.`);
    }
    if (message.content.length > MAX_MESSAGE_LENGTH) {
      invalid(`Message ${index} exceeds the allowed size.`);
    }
    totalLength += message.content.length;
  });
  if (totalLength > MAX_REQUEST_LENGTH) {
    invalid('AI request exceeds the allowed size.');
  }

  const options = request.options || {};
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    invalid('Generation options must be an object.');
  }
  if (
    options.temperature !== undefined
    && (
      typeof options.temperature !== 'number'
      || !Number.isFinite(options.temperature)
      || options.temperature < 0
      || options.temperature > MAX_TEMPERATURE
    )
  ) {
    invalid('Temperature must be a number between 0 and 2.');
  }
  if (
    options.maxTokens !== undefined
    && (
      !Number.isInteger(options.maxTokens)
      || options.maxTokens < 1
      || options.maxTokens > MAX_TOKENS
    )
  ) {
    invalid('maxTokens must be an integer between 1 and 32768.');
  }
  if (
    options.responseFormat !== undefined
    && options.responseFormat !== null
    && !SUPPORTED_RESPONSE_FORMATS.has(options.responseFormat)
  ) {
    invalid('Unsupported response format.');
  }
  if (request.metadata !== undefined) {
    if (!request.metadata || typeof request.metadata !== 'object' || Array.isArray(request.metadata)) {
      invalid('Request metadata must be an object.');
    }
  }

  return request;
}

module.exports = {
  validateRequest,
};
