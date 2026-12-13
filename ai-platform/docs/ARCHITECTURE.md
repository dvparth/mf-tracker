# AI Platform Architecture

## Boundary

Provider-extensible AI execution platform, currently supporting Groq. It receives complete messages assembled by the consumer application and returns normalized text and provider metadata.

The platform does not:

- Generate consumer prompts.
- Prepare application-specific context.
- Interpret application response schemas.
- Apply consumer business rules.
- Know about a consumer's domain.

The consumer backend does:

- Build system, developer, and user prompts.
- Prepare application-specific context.
- Call the AI execution abstraction.
- Parse and validate domain responses.
- Apply business-specific validation and fallback logic.

## Structure

```text
ai-platform/
  src/
    core/
      aiClient.js
      requestValidator.js
      responseNormalizer.js
    errors/
      AIPlatformError.js
    providers/
      providerFactory.js
      groq/
        groqAdapter.js
    config/
      providerConfig.js
    index.js
  tests/
  docs/
  package.json
  README.md
```

## Execution Flow

1. The consumer builds complete prompts and context.
2. The consumer execution adapter creates a generic platform request.
3. `aiClient.generate()` validates the request and model allowlist.
4. The provider factory creates the configured provider adapter.
5. The Groq adapter translates the generic request, handles credentials/timeouts/fallback, and normalizes the response.
6. The consumer validates the returned text using application-owned rules.

## Future Extraction

The current local execution mode calls the module in-process. The consumer depends on an execution abstraction, not the provider implementation. A future remote adapter can implement the same `generate()` contract and be selected by configuration without changing prompt construction or application validation.

Phase 1 does not implement or deploy a remote service.
