function validateSecurityConfig(env = process.env) {
    if (env.NODE_ENV !== 'production') return;

    const secret = env.JWT_SECRET;
    const weakSecrets = new Set([
        'secret',
        'changeme',
        'jwt-secret',
        'your-jwt-secret',
        'development-secret'
    ]);
    if (!secret || secret.length < 32 || weakSecrets.has(secret.toLowerCase())) {
        throw new Error('Production requires JWT_SECRET to be at least 32 cryptographically random characters.');
    }

    if (!env.FRONTEND_URL) {
        throw new Error('Production requires FRONTEND_URL to be configured.');
    }
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
        throw new Error('Production requires Google OAuth credentials.');
    }
}

module.exports = { validateSecurityConfig };
