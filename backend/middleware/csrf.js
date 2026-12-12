const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const JWT_ISSUER = process.env.JWT_ISSUER || 'mf-tracker-api';
const CSRF_AUDIENCE = process.env.JWT_CSRF_AUDIENCE || 'mf-tracker-csrf';

function normalizeOrigin(value) {
    if (!value) return null;
    try {
        return new URL(value).origin;
    } catch {
        return null;
    }
}

function getTrustedOrigins() {
    return [process.env.FRONTEND_URL, 'http://localhost:3000', 'https://localhost:3000']
        .map(normalizeOrigin)
        .filter(Boolean);
}

function requireTrustedOrigin(req, res, next) {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();

    const origin = normalizeOrigin(req.get('origin'));
    const referer = !req.get('origin') ? normalizeOrigin(req.get('referer')) : null;
    const requestOrigin = origin || referer;

    if (process.env.NODE_ENV !== 'production') {
        if (requestOrigin) {
            try {
                const hostname = new URL(requestOrigin).hostname;
                if (['localhost', '127.0.0.1', '::1'].includes(hostname) || getTrustedOrigins().includes(requestOrigin)) {
                    return next();
                }
            } catch {}
        }
        if (!requestOrigin) return next();
        return res.status(403).json({ error: 'Untrusted request origin' });
    }

    if (!requestOrigin || !getTrustedOrigins().includes(requestOrigin)) {
        return res.status(403).json({ error: 'Untrusted request origin' });
    }
    return next();
}

function createCsrfToken(user) {
    return jwt.sign(
        {
            sub: user.id,
            typ: 'csrf',
            nonce: crypto.randomUUID()
        },
        process.env.JWT_SECRET,
        {
            expiresIn: '2h',
            issuer: JWT_ISSUER,
            audience: CSRF_AUDIENCE,
            algorithm: 'HS256'
        }
    );
}

function requireCsrf(req, res, next) {
    const token = req.get('x-csrf-token');
    if (!token) {
        return res.status(403).json({ error: 'CSRF token required' });
    }

    try {
        const payload = jwt.verify(token, process.env.JWT_SECRET, {
            issuer: JWT_ISSUER,
            audience: CSRF_AUDIENCE,
            algorithms: ['HS256']
        });

        if (payload.typ !== 'csrf' || payload.sub !== req.user.id) {
            return res.status(403).json({ error: 'Invalid CSRF token' });
        }

        return next();
    } catch (e) {
        return res.status(403).json({ error: 'Invalid CSRF token' });
    }
}

module.exports = {
    createCsrfToken,
    requireCsrf,
    requireTrustedOrigin,
    JWT_ISSUER
};
