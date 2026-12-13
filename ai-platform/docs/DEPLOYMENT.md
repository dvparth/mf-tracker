# Render deployment

The service can be deployed as an independent Render Web Service from this directory.

## Runtime

- Runtime: Node.js 18 or newer
- Build command: `npm install`
- Start command: `npm start`
- Health-check path: `/health`

Render terminates TLS. Set `NODE_ENV=production` so the service requires an HTTPS-forwarded request.

## Required environment variables

Configure these values in the Render dashboard or secret environment:

- `AI_PLATFORM_CONSUMER_KEYS`: JSON object mapping consumer identifiers to arrays of API keys.
- `GROQ_API_KEY`: Groq provider credential.
- `NODE_ENV`: `production`.

Optional:

- `GROQ_API_KEY_ALTERNATE`
- `GROQ_MODEL`
- `GROQ_ALLOWED_MODELS`
- `GROQ_TIMEOUT_MS`
- `GROQ_MAX_RESPONSE_BYTES`
- `AI_PLATFORM_REQUEST_BODY_LIMIT`
- `AI_PLATFORM_EXECUTION_TIMEOUT_MS`
- `AI_PLATFORM_RATE_LIMIT_MAX`
- `AI_PLATFORM_RATE_LIMIT_WINDOW_MS`

Do not put real credentials in repository files or documentation.

## Key rotation

1. Generate a key locally with `npm run generate-key`.
2. Add the new key to the consumer's array in `AI_PLATFORM_CONSUMER_KEYS`.
3. Restart or redeploy the service.
4. Update the consumer application's `AI_PLATFORM_API_KEY`.
5. Remove the old key from the array after the consumer has rotated.

The service accepts multiple keys for one consumer.

## MF Tracker integration

MF Tracker remains the prompt and business-rule owner. It can use local or remote execution:

- `AI_EXECUTION_MODE=local`: use the existing local Groq client. This is the default.
- `AI_EXECUTION_MODE=remote`: call the standalone service.

Remote mode requires:

- `AI_PLATFORM_BASE_URL`: HTTPS service URL.
- `AI_PLATFORM_API_KEY`: key accepted by the platform.
- `AI_PLATFORM_NETWORK_TIMEOUT_MS`: optional network timeout, defaults to 30000 ms.

Provider credentials remain on the platform in remote mode. MF Tracker does not expose the platform API key to the frontend.

Remote failures do not fall back to local execution.

## Current limitations

- The in-memory rate limiter is process-local and is not shared across Render instances.
- Authentication uses environment variables only.
- A database-backed consumer registry is explicitly reserved for Phase 3 and is not implemented.
