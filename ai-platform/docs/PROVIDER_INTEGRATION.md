# Provider Integration

Provider-extensible AI execution platform, currently supporting Groq.

## Current Provider

Phase 1 includes only the Groq adapter. The adapter translates the generic request to Groq's chat-completions request format and translates the response to the generic contract.

The adapter owns:

- Groq endpoint and request fields.
- Credential selection and alternate-key fallback.
- Groq JSON-mode retry behavior.
- Provider timeout and response-size limits.
- Provider error normalization.

## Adding a Provider

1. Add a provider adapter under `src/providers/<provider>/`.
2. Add provider configuration to `src/config/providerConfig.js`.
3. Register the adapter in `src/providers/providerFactory.js`.
4. Keep the adapter limited to generic execution mechanics.
5. Add mocked tests for validation, timeout, malformed responses, failures, and response normalization.
6. Add provider-specific configuration documentation.

Do not add consumer prompts or business rules to a provider adapter.

## Security

- Provider credentials remain server-side.
- The consumer cannot submit credentials.
- Provider/model selection is restricted to configured allowlists.
- Prompt content is not logged.
- Provider response details are not logged.
- Requests and responses are bounded.
- Timeouts are enforced.

## Groq Configuration

`GROQ_MODEL` selects the configured model. `GROQ_ALLOWED_MODELS` can define a comma-separated allowlist. If no allowlist is provided, only `GROQ_MODEL` is accepted.

The primary key is `GROQ_API_KEY`; `GROQ_API_KEY_ALTERNATE` is optional. The adapter tries each distinct configured key until one succeeds.

The configured Groq chat-completions contract supports `system`, `user`, and `assistant` message roles. It does not directly support `developer` messages, so the platform rejects that role rather than converting it to a system message.
