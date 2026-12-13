# AI Platform Extraction Plan

## Phase 1 Result

Phase 1 isolates generic provider execution in `ai-platform/`. MF Tracker still owns prompt generation, context preparation, response interpretation, financial validation, and business rules.

The consumer backend depends on `backend/services/aiExecutionService.js`, which currently selects local execution. It does not import a provider adapter or provider SDK.

## Phase 2 Extraction

1. Create a separate repository from the `ai-platform/` directory.
2. Preserve `src/index.js` as the public package entry point.
3. Add an authenticated HTTPS remote server in the separate repository.
4. Define the remote request/response contract from `ai-platform/docs/API_CONTRACT.md`.
5. Move provider credentials to the remote service's secret manager.
6. Implement a remote execution adapter in MF Tracker that calls the authenticated service.
7. Select the adapter through `AI_EXECUTION_MODE=remote`.
8. Keep `backend/services/aiExecutionService.js` as the consumer-facing abstraction.
9. Preserve the existing local adapter for development and fallback/testing.
10. Add remote contract, authentication, timeout, retry, and observability tests.
11. Deploy the remote service only after contract and security review.

No MF Tracker prompt or domain-validation code needs to move for Phase 2.

## Compatibility Requirements

- Prompt generation remains in MF Tracker.
- Portfolio context remains application-owned.
- Financial validation remains application-owned.
- The endpoint response contract remains unchanged.
- Provider credentials never move to the frontend.
- Remote execution must use the same generic request/response contract.
