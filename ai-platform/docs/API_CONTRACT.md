# AI Platform API Contract

## Public Interface

`createAIClient()` returns an object with:

- `generate(request)`: execute a provider request.
- `isConfigured(provider)`: report whether the provider has credentials.

## Generate Request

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

### Validation

- `provider` must be a supported provider identifier.
- The platform selects the provider model from its configured default.
- A consumer-supplied `model` field is ignored.
- `messages` must be a non-empty array with at most 20 entries.
- Supported roles are `system`, `user`, and `assistant`.
- `developer` is not supported by the configured Groq chat-completions contract and is rejected.
- Message content must be non-empty string data.
- Message and aggregate request sizes are bounded.
- `temperature` must be between 0 and 2.
- `maxTokens` must be an integer between 1 and 32768.
- `responseFormat` supports `json`, `text`, or `null`.
- `metadata` must be an object when supplied.

The platform does not alter message content.

## Generate Response

```json
{
  "reply": "Provider text output",
  "model": "Provider-reported model",
  "provider": "groq"
}
```

## Errors

Errors are `AIPlatformError` instances with:

- `status`: HTTP-compatible status.
- `code`: stable machine-readable code.
- `message`: safe, provider-neutral message.
- `retryAfterSeconds`: optional retry delay for rate limits.

Provider details and credentials are never included in error messages.
