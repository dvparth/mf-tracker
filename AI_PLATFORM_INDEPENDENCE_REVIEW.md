# AI Platform Independence Review

## Current verdict

**REMOTE-ONLY CONSUMER**

The MF Tracker repository currently contains the remote consumer integration only. The standalone AI Execution Platform source is not part of this repository.

MF Tracker does not:

- Import the standalone platform package.
- Execute Groq locally.
- Read `GROQ_API_KEY`, `GROQ_API_KEY_ALTERNATE`, or `GROQ_MODEL`.
- Select an AI model.
- Fall back to local execution.

## Consumer responsibilities

MF Tracker remains responsible for:

- Generating system and user prompts.
- Preparing portfolio, market, and news context.
- Sending complete messages to the platform.
- Parsing and validating the platform response.
- Applying financial/business rules.
- Selecting rule-based fallback behavior.

The primary consumer files are:

- `backend/services/aiExecutionService.js`
- `backend/adapters/remoteAIExecutionAdapter.js`
- `backend/services/llmService.js`
- `backend/routes/portfolioInsight.js`

## Platform responsibilities

The standalone AI Execution Platform is responsible for:

- Authentication of consumers.
- Generic request validation.
- Groq provider credentials.
- Platform-configured model selection.
- Provider request execution.
- Timeout and provider error normalization.
- Normalized response generation.

The platform receives complete messages and does not modify their content.

## Request contract

MF Tracker sends:

- `provider: "groq"`.
- A complete `messages` array.
- Generic generation options.
- Application metadata.

MF Tracker does not send:

- `model`.
- `GROQ_API_KEY`.
- `GROQ_API_KEY_ALTERNATE`.

The platform's configured model is selected from its own environment.

## Error handling

Remote failures are normalized by `backend/adapters/remoteAIExecutionAdapter.js`.

- Authentication failure: HTTP 401.
- Invalid remote request: HTTP 400.
- Rate limit: HTTP 429.
- Timeout: HTTP 504.
- Network or unavailable service failure: HTTP 503.
- Other platform failures: their safe status where applicable.

`backend/routes/portfolioInsight.js` converts unavailable AI execution to a safe HTTP 503 response:

```json
{
  "error": "Unable to generate portfolio insight.",
  "message": "AI insights are temporarily busy. Please try again in a moment."
}
```

Internal error codes and provider details are not exposed.

## Configuration

MF Tracker requires:

- `AI_PLATFORM_BASE_URL`
- `AI_PLATFORM_API_KEY`

Optional:

- `AI_PLATFORM_NETWORK_TIMEOUT_MS` (defaults to 30000 ms)

Production requires `AI_PLATFORM_BASE_URL` to use HTTPS.

## Current limitations

- The standalone platform source and tests are not in this repository.
- A database-backed consumer registry is intentionally out of scope.
- The platform's process-local rate limiter is not shared across instances.
- MF Tracker does not have local execution or remote-to-local fallback.

## Verification

The current backend behavior is verified by:

```powershell
npm --prefix backend test
```

The backend suite covers remote request construction, Bearer authentication, response normalization, authentication failure, timeout, unavailable service handling, and prompt ownership.
