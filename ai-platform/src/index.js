const { createAIClient } = require('./core/aiClient');
const AIPlatformError = require('./errors/AIPlatformError');

module.exports = {
  createAIClient,
  AIPlatformError,
};
