class AIExecutionError extends Error {
  constructor(message, {
    status = 502,
    code = 'AI_EXECUTION_ERROR',
    retryAfterSeconds = null,
    url = null,
  } = {}) {
    super(message);
    this.name = 'AIExecutionError';
    this.status = status;
    this.code = code;
    if (retryAfterSeconds !== null) {
      this.retryAfterSeconds = retryAfterSeconds;
    }
    if (url) {
      this.url = url;
    }
  }
}

module.exports = AIExecutionError;
