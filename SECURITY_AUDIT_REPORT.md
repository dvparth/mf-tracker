# Security Audit Report

## Executive Summary

A focused adversarial review found 5 reported findings: 0 P0, 1 P1, 3 P2, and 1 P3. The confirmed data-integrity issue was concurrent holdings updates. The remaining items were dependency, authentication configuration, abuse protection, and AI prompt hardening risks.

The implementation now uses atomic per-user holdings updates, explicit JWT types and algorithms, startup JWT/OAuth/origin validation, trusted-origin and CSRF enforcement, dedicated mutation limits, strict AI schemas and cache isolation, and bounded outbound provider requests. Final npm audits found 0 vulnerabilities in both package trees.

## Scope and Methodology

Reviewed backend routes, middleware, models, authentication, provider adapters, AI services, package manifests and lockfiles, deployment configuration, and frontend tests. Used a read-only security review, source inspection, dependency audits, targeted backend tests, frontend tests, and a production frontend build.

## Findings

| ID | Severity | Confidence | Location | Status |
|---|---|---|---|---|
| SEC-001 | P1 High | 9/10 | package manifests and lockfiles | Dependency graph remediated |
| SEC-002 | P2 Medium | 9/10 | `backend/routes/userHoldings.js:79-100,132-138` | Fixed with atomic update filters |
| SEC-003 | P2 Medium | 9/10 | auth, CSRF, and server startup | Fixed with validation and explicit JWT verification |
| SEC-004 | P2 Medium | 8/10 | server and holdings routes | Fixed with a user/IP mutation limiter |
| SEC-005 | P3 Low | 8/10 | AI prompt and context services | Hardened schema, cache keying, and provider limits |

## Finding Details

### SEC-001: Vulnerable dependency graph

Direct and transitive npm vulnerabilities were reported in Axios, MongoDB/Mongoose, React Router, and build tooling. The package manifests and lockfiles were updated. Both full npm audits now return 0 vulnerabilities.

### SEC-002: Holdings limit and duplicate race

The previous read/check/write flow allowed concurrent requests to observe stale counts or missing array entries. POST and PUT now first update existing entries and otherwise use an atomic MongoDB update with `$expr` per-user count enforcement and `'holdings.scheme_code': { $ne: code }` duplicate prevention. Duplicate codes in a request are collapsed before writes.

### SEC-003: JWT configuration and token verification

The production process now fails safely if `JWT_SECRET`, `FRONTEND_URL`, or Google OAuth credentials are missing or weak. Auth and CSRF JWT verification explicitly require HS256, issuer, audience, and token types.

### SEC-004: Mutation abuse protection

Holdings routes now have a dedicated mutation limiter. State-changing requests require a trusted origin and CSRF token.

### SEC-005: AI prompt and response hardening

AI request fields are bounded, output is required to contain exactly three valid cards and bounded text, and related scheme identifiers must belong to the submitted portfolio. Cache keys include the authenticated user. Remote AI Platform calls use a configurable network timeout; provider credentials and provider response limits remain on the standalone platform. Yahoo/MF provider calls use their existing timeouts and response limits.

## Remaining Risks

- MongoDB standalone deployments may not support every transaction pattern, so atomic array updates are preferred over multi-document transactions here.
- Legacy duplicate array entries created before this remediation can remain until updated or deleted.
- OAuth provider availability and Google account-security controls remain external dependencies.
- Refresh tokens are not maintained in the application, as none are required by the existing product flow.

## Verification

- Backend security tests: 6 passed, 0 failed.
- Frontend tests: 1 test file and 1 test passed.
- Frontend production build: passed.
- Backend npm audit: 0 vulnerabilities.
- Frontend npm audit: 0 vulnerabilities.

## Production Deployment Actions

Set `JWT_SECRET` to at least 32 cryptographically random characters. Set `JWT_ISSUER`, `JWT_AUDIENCE`, `JWT_CSRF_AUDIENCE`, `FRONTEND_URL`, Google OAuth credentials, and `MONGO_URI` through the hosting platform. Rotate any previously weak secret and re-authenticate existing sessions. Do not commit `.env` files.
