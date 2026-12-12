const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-for-hs256-security';
process.env.JWT_AUDIENCE = 'mf-tracker-web';
process.env.JWT_ISSUER = 'mf-tracker-api';
process.env.JWT_CSRF_AUDIENCE = 'mf-tracker-csrf';

const app = require('../server');
const User = require('../models/User');
const { validateSecurityConfig } = require('../config/security');
const { requireTrustedOrigin, createCsrfToken } = require('../middleware/csrf');

function authToken(id = 'user-a') {
  return jwt.sign(
    { typ: 'auth', id, name: 'Test User', email: 'test@example.com' },
    process.env.JWT_SECRET,
    { expiresIn: '1h', issuer: process.env.JWT_ISSUER, audience: process.env.JWT_AUDIENCE, algorithm: 'HS256' }
  );
}

function cookie(id) {
  return `mf_auth=${authToken(id)}`;
}

function csrfToken(id) {
  return createCsrfToken({ id });
}

test('production JWT configuration rejects missing and weak secrets', () => {
  assert.throws(() => validateSecurityConfig({
    NODE_ENV: 'production',
    JWT_SECRET: 'short',
    FRONTEND_URL: 'https://example.com',
    GOOGLE_CLIENT_ID: 'id',
    GOOGLE_CLIENT_SECRET: 'secret'
  }), /JWT_SECRET/);
});

test('expired JWT and wrong issuer/audience are rejected', async () => {
  const expired = jwt.sign(
    { typ: 'auth', id: 'user-a' },
    process.env.JWT_SECRET,
    { expiresIn: '-1s', issuer: process.env.JWT_ISSUER, audience: process.env.JWT_AUDIENCE }
  );
  const wrongAudience = jwt.sign(
    { typ: 'auth', id: 'user-a' },
    process.env.JWT_SECRET,
    { issuer: process.env.JWT_ISSUER, audience: 'wrong-audience', expiresIn: '1h' }
  );

  await request(app).get('/user/holdings').set('Cookie', `mf_auth=${expired}`).expect(401);
  await request(app).get('/user/holdings').set('Cookie', `mf_auth=${wrongAudience}`).expect(401);
});

test('holdings require authentication, CSRF, and a trusted origin', async () => {
  await request(app).get('/user/holdings').expect(401);
  await request(app)
    .post('/user/holdings')
    .set('Cookie', cookie('user-a'))
    .send({ holdings: [{ scheme_code: 123, principal: 100, unit: 1 }] })
    .expect(403);
  await request(app)
    .post('/user/holdings')
    .set('Cookie', cookie('user-a'))
    .set('origin', 'https://evil.example')
    .set('x-csrf-token', csrfToken('user-a'))
    .send({ holdings: [{ scheme_code: 123, principal: 100, unit: 1 }] })
    .expect(403);
});

test('invalid holdings values and request limits are rejected', async () => {
  const headers = {
    Cookie: cookie('user-a'),
    'x-csrf-token': csrfToken('user-a')
  };
  await request(app).post('/user/holdings').set(headers)
    .send({ holdings: [{ scheme_code: -1, principal: 100, unit: 1 }] })
    .expect(400);
  await request(app).post('/user/holdings').set(headers)
    .send({ holdings: [{ scheme_code: 123, principal: -1, unit: 1 }] })
    .expect(400);
  await request(app).post('/user/holdings').set(headers)
    .send({ holdings: Array.from({ length: 26 }, (_, i) => ({ scheme_code: i + 1, principal: 1, unit: 1 })) })
    .expect(400);
});

test('per-user holdings limit rejects a batch that would exceed 100', async () => {
  const originalUpdateOne = User.updateOne;
  const originalFindOne = User.findOne;
  let holdings = Array.from({ length: 99 }, (_, i) => ({ scheme_code: i + 1, principal: 1, unit: 1 }));
  User.findOne = () => ({ lean: async () => ({ googleId: 'user-a', holdings }) });
  User.updateOne = async () => ({ matchedCount: 0, modifiedCount: 0 });

  const headers = {
    Cookie: cookie('user-a'),
    'x-csrf-token': csrfToken('user-a')
  };
  await request(app).post('/user/holdings').set(headers)
    .send({ holdings: [
      { scheme_code: 100, principal: 1, unit: 1 },
      { scheme_code: 101, principal: 1, unit: 1 }
    ] })
    .expect(400);

  User.updateOne = originalUpdateOne;
  User.findOne = originalFindOne;
});

test('AI invalid payloads and oversized payloads are rejected', async () => {
  await request(app)
    .post('/api/portfolioInsight')
    .set('Cookie', cookie('user-a'))
    .send({ portfolio: { currentValue: 1 } })
    .expect(400);

  const largeString = 'x'.repeat(220_000);
  await request(app)
    .post('/api/portfolioInsight')
    .set('Cookie', cookie('user-a'))
    .set('Content-Type', 'application/json')
    .send(JSON.stringify({ portfolio: largeString }))
    .expect(413);
});
