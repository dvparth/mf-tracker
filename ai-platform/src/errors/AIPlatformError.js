class AIPlatformError extends Error {
  constructor(message, {
    status = 502,
    code = 'AI_PROVIDER_ERROR',
    retryAfterSeconds = null,
    cause = null,
  } = {}) {
    super(message);
    this.name = 'AIPlatformError';
    this.status = status;
    this.code = code;
    if (retryAfterSeconds !== null) {
      this.retryAfterSeconds = retryAfterSeconds;
    }
    if (cause) {
      this.cause = cause;
    }
  }
}

module.exports = AIPlatformError;
