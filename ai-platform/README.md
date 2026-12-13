# AI Execution Platform

The AI Execution Platform is an independently deployable CommonJS Node.js service. It currently supports Groq and executes complete messages without changing their content.

The consumer application owns prompt generation, application-specific context, response interpretation, and business rules. The platform owns provider configuration, request validation, provider execution, response normalization, timeout handling, retries, authentication, and basic usage protection.

## Local startup

Requires Node.js 18 or newer.

```powershell
npm install
npm start
```

The service loads `ai-platform/.env` through dotenv and listens on `PORT` or port 3000. `GET /health` is public. Never commit real credentials in `.env`.

## Environment configuration

Required:

- `AI_PLATFORM_CONSUMER_KEYS`: JSON object mapping consumer identifiers to arrays of accepted API keys.
- `GROQ_API_KEY`: provider credential.

Optional:

- `PORT`: HTTP port, defaults to 3000.
- `NODE_ENV`: set to `production` to require HTTPS.
- `GROQ_API_KEY_ALTERNATE`: optional Groq fallback credential.
- `GROQ_MODEL`: configured default model.
- `GROQ_ALLOWED_MODELS`: comma-separated model allowlist.
- `GROQ_TIMEOUT_MS`: provider timeout, defaults to 30000 ms.
- `GROQ_MAX_RESPONSE_BYTES`: provider response limit, defaults to 250000 bytes.
- `AI_PLATFORM_REQUEST_BODY_LIMIT`: Express body limit, defaults to `256kb`.
- `AI_PLATFORM_EXECUTION_TIMEOUT_MS`: service execution timeout, defaults to 30000 ms.
- `AI_PLATFORM_RATE_LIMIT_MAX`: requests per consumer window, defaults to 60.
- `AI_PLATFORM_RATE_LIMIT_WINDOW_MS`: rate-limit window, defaults to 60000 ms.

Example configuration:

```json
{
  "consumer-a": ["<CONSUMER_A_SECRET>"],
  "consumer-b": ["<CONSUMER_B_SECRET>"]
}
```

Do not commit real credentials. Generate a key with:

```powershell
npm run generate-key
```

## Authentication and key rotation

Consumers send the key as a Bearer token:

```text
Authorization: Bearer <consumer-api-key>
```

The service parses `AI_PLATFORM_CONSUMER_KEYS`, identifies the matching consumer, and compares keys using a fixed-length SHA-256 digest with constant-time comparison. Multiple keys for one consumer are accepted, so a key can be rotated by adding a replacement key before removing the old key.

Missing or invalid credentials receive HTTP 401. Invalid authentication configuration prevents the service from starting.

## API

### Health

```text
GET /health
```

Response:

```json
{
  "status": "ok",
  "service": "ai-execution-platform",
  "version": "1.0.0"
}
```

### Execute

```text
POST /v1/execute
Authorization: Bearer <consumer-api-key>
Content-Type: application/json
```

Request:

```json
{
  "provider": "groq",
  "messages": [
    { "role": "system", "content": "Consumer-generated system prompt" },
    { "role": "user", "content": "Consumer-generated user prompt" }
  ],
  "options": {
    "temperature": 0.2,
    "maxTokens": 1800,
    "responseFormat": "json"
  },
  "metadata": {
    "application": "consumer-name",
    "operation": "operation-name"
  }
}
```

The platform validates the request but never modifies message content.

Response:

```json
{
  "reply": "Provider text output",
  "model": "Provider-reported model",
  "provider": "groq"
}
```

Errors use this safe shape:

```json
{
  "error": {
    "code": "PROVIDER_FAILURE",
    "message": "AI provider request failed."
  }
}
```

## Package interface

```js
const { createAIClient } = require('./src');
const client = createAIClient();

const result = await client.generate({
  provider: 'groq',
  messages: [
    { role: 'system', content: 'Summarize the supplied customer text.' },
    { role: 'user', content: 'Customer text: The delivery arrived late.' },
  ],
  options: {
    temperature: 0.2,
    maxTokens: 1800,
    responseFormat: 'json',
  },
});
```

The package interface remains available through `src/index.js`.

## Tests

```powershell
npm --prefix ai-platform test
```

The tests use mocked provider responses and do not incur AI API costs.

## Limitations

- Rate limiting is process-local and is not shared across multiple service instances.
- Consumer credentials are loaded from environment variables only.
- The database-backed consumer registry described for Phase 3 is intentionally out of scope.
- Only Groq is supported.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [API contract](docs/API_CONTRACT.md)
- [Provider integration](docs/PROVIDER_INTEGRATION.md)
- [Render deployment](docs/DEPLOYMENT.md)
