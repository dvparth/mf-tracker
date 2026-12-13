const { ensureCanonical } = require('./normalizeSchemeData');

function createHybridAdapter({
    mfapiAdapter,
    rapidapiAdapter,
    normalize = ensureCanonical
}) {
    async function fetch(scheme, rapidKey, rapidHost) {
        const mfapiPromise = mfapiAdapter.fetch(scheme)
            .catch(() => ({ entries: [], meta: {}, source: 'mfapi' }));

        let rapidResponse = null;
        if (rapidKey && rapidHost) {
            try {
                rapidResponse = await rapidapiAdapter.fetchLatest(
                    [scheme.scheme_code],
                    rapidKey,
                    rapidHost
                );
            } catch (error) {
                console.error('RapidAPI batch fetch error:', error.message);
            }
        }

        const mfapiPayload = normalize(await mfapiPromise);
        const entries = mfapiPayload.entries.slice();
        let meta = mfapiPayload.meta || { scheme_name: '' };
        let source = 'mfapi';

        if (Array.isArray(rapidResponse)) {
            const code = Number(scheme.scheme_code);
            const found = rapidResponse.find(item => Number(item.Scheme_Code) === code);

            if (found) {
                const latestPayload = normalize({
                    entries: [{
                        date: found.Date,
                        nav: String(found.Net_Asset_Value)
                    }]
                });
                const latestEntry = latestPayload.entries[0];

                if (latestEntry) {
                    if (!entries.length || entries[0].date !== latestEntry.date) {
                        entries.unshift(latestEntry);
                    } else {
                        entries[0] = latestEntry;
                    }
                    source = 'rapidapi';
                }

                if (!meta.scheme_name) {
                    meta = { scheme_name: found.Scheme_Name || '' };
                }
            }
        }

        return normalize({ entries, meta, source });
    }

    return { fetch };
}

module.exports = {
    createHybridAdapter
};
