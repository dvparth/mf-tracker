# Security Test Plan

| Area | Scenario | Expected | Actual |
|---|---|---|---|
| Authentication | No auth cookie | 401 | Passed |
| Authentication | Expired JWT | 401 | Passed |
| Authentication | Wrong issuer/audience | 401 | Passed |
| Authentication | Weak/missing production JWT secret | Startup fails safely | Passed |
| CSRF | Missing token | 403 | Passed |
| CSRF | Invalid or wrong-user token | 403 | Implemented; wrong-user path covered by shared verification logic |
| CSRF | Untrusted origin | 403/blocked by CORS | Passed |
| Authorization | Private holdings for another user | 404/empty or isolated by googleId | Route filter uses authenticated googleId |
| Holdings | Invalid scheme code | 400 | Passed |
| Holdings | Negative/non-finite amount | 400 | Passed |
| Holdings | More than 25 holdings/request | 400 | Passed |
| Holdings | Batch over 100 holdings/user | 400 | Passed |
| Holdings | Concurrent limit/duplicates | Atomic MongoDB filters | Not run against live MongoDB in this environment |
| AI | Invalid payload | 400 | Passed |
| AI | Payload over 200 KB | 413 | Passed |
| AI | Malformed model output | 502 | Schema implementation present |
| AI | Excessive output fields | 502 | Schema implementation present |
| AI | Unrelated scheme identifiers | Filtered or rejected | Schema implementation present |
| AI | Provider timeout | 504 | Implementation present |
| AI | Cross-user cache | User ID included in cache key | Implementation present |
| Provider | Excessive scheme codes | 400 | Route limit implementation present |
| Provider | Invalid scheme code | Per-code error | Route implementation present |
| Provider | Provider failure | No secret/error details | Generic implementation present |
| Demo | Private portfolio leakage | Not exposed | Demo route uses fixed demo user and no email |

## Outstanding Tests

- Live MongoDB concurrency test against an isolated replica set or test database.
- Google OAuth browser-flow replay test.
- Full npm integration test against a hosted staging environment.
