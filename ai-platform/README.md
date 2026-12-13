# AI Execution Platform

Provider-extensible AI execution platform, currently supporting Groq. It executes complete AI messages and owns provider configuration, request validation, provider adapters, response normalization, timeout handling, retries, and safe error normalization.

The consumer application owns prompt generation, application-specific context, response interpretation, and business rules. The platform only executes the messages it receives.

## Package

The package is CommonJS and is located at `ai-platform/`. Its public entry point is `src/index.js`. The neutral package name is `ai-execution-platform`.

```js
const { createAIClient } = require('./ai-platform');
const client = createAIClient();

const result = await client.generate({
  provider: 'groq',
  model: 'openai/gpt-oss-20b',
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

The platform validates requests but never modifies message content. It does not generate prompts or interpret application-specific response schemas.

## Configuration

- `GROQ_API_KEY`: primary server-side credential.
- `GROQ_API_KEY_ALTERNATE`: optional fallback credential.
- `GROQ_MODEL`: configured default model.
- `GROQ_ALLOWED_MODELS`: optional comma-separated model allowlist. When absent, only `GROQ_MODEL` is accepted.
- `GROQ_TIMEOUT_MS`: optional timeout in milliseconds; default 30 seconds.
- `GROQ_MAX_RESPONSE_BYTES`: optional response limit; default 250 KB.

Credentials are read only on the server. They must never be sent to the frontend or included in consumer request payloads.

## Tests

```powershell
npm --prefix ai-platform test
```

The tests use mocked provider responses and do not incur AI API costs.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [API contract](docs/API_CONTRACT.md)
- [Provider integration](docs/PROVIDER_INTEGRATION.md)
