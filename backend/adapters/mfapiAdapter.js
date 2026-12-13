const axios = require('axios');
const { ensureCanonical } = require('./normalizeSchemeData');

function createMfapiAdapter({ httpClient = axios, cache = new Map(), normalize = ensureCanonical } = {}) {
    async function fetch(scheme) {
        const code = String(scheme.scheme_code);
        if (cache.has(code)) return cache.get(code);

        const requestPromise = (async () => {
            const response = await httpClient.get(`https://api.mfapi.in/mf/${code}`, {
                timeout: 8000,
                maxRedirects: 0,
                maxContentLength: 4 * 1024 * 1024
            });
            const payload = response && response.data ? response.data : {};
            return normalize({
                entries: payload.data,
                meta: payload.meta,
                source: 'mfapi'
            });
        })();

        cache.set(code, requestPromise);
        try {
            return await requestPromise;
        } catch (error) {
            cache.delete(code);
            throw error;
        }
    }

    return { fetch };
}

const defaultMfapiAdapter = createMfapiAdapter();

module.exports = {
    createMfapiAdapter,
    mfapiAdapter: defaultMfapiAdapter
};
