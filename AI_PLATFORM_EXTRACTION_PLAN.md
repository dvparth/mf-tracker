# AI Platform Extraction Status

## Current architecture

MF Tracker is a remote-only consumer of the standalone AI Execution Platform.

- `backend/services/aiExecutionService.js` creates the remote execution client.
- `backend/adapters/remoteAIExecutionAdapter.js` sends `POST /v1/execute` to the configured platform URL.
- `backend/routes/portfolioInsight.js` supplies MF Tracker-generated prompts and owns response interpretation and financial validation.
- The standalone platform owns provider credentials, model selection, provider execution, timeout handling, response normalization, authentication, and basic usage protection.

MF Tracker no longer has a local AI execution mode and does not import the standalone platform package.

## Ownership boundary

MF Tracker owns:

- System and user prompt generation.
- Portfolio and market context generation.
- Application-specific response parsing and validation.
- Financial/business rules.
- Rule-based fallback behavior.

The standalone AI Execution Platform owns:

- Complete-message execution.
- Groq provider integration.
- Provider credential storage.
- Platform-configured model selection.
- Generic request validation.
- Provider timeout and error normalization.
- Consumer authentication.

## Consumer contract

MF Tracker sends:

- `provider: "groq"`.
- Complete `messages` in their original order.
- Generic generation options.
- Application metadata.

MF Tracker does not send:

- A Groq API key.
- A model identifier.
- Provider credentials.

The platform selects its configured Groq model and validates the request before provider execution.

## Environment configuration

Required for AI portfolio insights:

- `AI_PLATFORM_BASE_URL`: HTTPS base URL of the standalone platform in production.
- `AI_PLATFORM_API_KEY`: consumer key accepted by the platform.

Optional:

- `AI_PLATFORM_NETWORK_TIMEOUT_MS`: backend network timeout in milliseconds; defaults to 30000.

The platform's provider credentials and model configuration remain on the standalone platform.

## Current limitations

- A database-backed consumer registry is out of scope.
- The platform's process-local rate limiter is not shared across instances.
- The MF Tracker backend does not fall back to local execution when the platform is unavailable.
- No external repository, deployment, or production configuration action is part of this repository.
