# Security Remediation Log

## Branch

- `security/deep-security-remediation`

## Changes

| File | Vulnerability addressed | Change |
|---|---|---|
| `backend/config/security.js` | Weak/missing production configuration | Added fail-fast JWT secret, frontend origin, and OAuth credential validation |
| `backend/server.js` | CORS/error handling and startup | Rejected untrusted CORS origins without generating a 500; added startup validation |
| `backend/middleware/authMiddleware.js` | JWT algorithm and type confusion | Enforced HS256, issuer, audience, and auth token type |
| `backend/middleware/csrf.js` | CSRF and origin validation | Added trusted-origin enforcement and explicit CSRF algorithm/type verification |
| `backend/routes/auth.js` | Session/JWT claims | Added auth token type, HS256 signing, and origin protection for logout |
| `backend/routes/userHoldings.js` | Holdings race/duplicate/limit | Added atomic updates, duplicate prevention, batch deduplication, and limit checks |
| `backend/middleware/rateLimits.js` | Mutation abuse | Added dedicated mutation limiter |
| `backend/routes/portfolioInsight.js` | AI cache and schema | Added user-scoped cache keys and strict output validation |
| `backend/adapters/remoteAIExecutionAdapter.js` | Remote AI timeout | Added configurable network timeout and safe error normalization |
| `backend/services/portfolioContextService.js` | Yahoo provider limits | Added timeout, redirects, and 1 MB response cap |
| `backend/adapters/mfAdapter.js` | MF/RapidAPI response limits | Added response-size limits and fixed redirects |
| `backend/routes/mf.js` | External host and provider errors | Fixed RapidAPI host and removed provider error leakage |
| `backend/routes/schemes.js` | Search provider response size | Added 1 MB response cap |
| `backend/routes/demo.js` | Public profile data minimization | Removed demo email exposure |
| backend package files | Dependency vulnerabilities | Updated dependencies and lockfile |
| frontend package files | Dependency vulnerabilities | Updated dependencies and lockfile |
| `backend/test/security.test.js` | Security regression coverage | Added backend authentication, CSRF, origin, and holdings tests |

## Tests Added

- Missing production JWT secret rejected
- Weak production JWT secret rejected
- Expired JWT rejected
- Wrong JWT audience/issuer rejected
- Unauthenticated holdings rejected
- Missing CSRF rejected
- Untrusted origin rejected
- Negative, invalid, and excessive holdings rejected
- Holdings batch over the per-user limit rejected
- Invalid AI payload rejected
- Oversized AI payload rejected

## Verification Results

- Backend security tests: 6 passed
- Frontend tests: 1 passed
- Frontend build: passed
- Backend audit: 0 vulnerabilities
- Frontend audit: 0 vulnerabilities
