const axios = require('axios');

function createRapidapiAdapter({ httpClient = axios, schedule = setTimeout } = {}) {
    let requestQueue = new Set();
    let batchPromise = null;

    async function fetchLatest(schemeCodes, rapidKey, rapidHost) {
        schemeCodes.forEach(code => requestQueue.add(String(code)));

        if (batchPromise) return batchPromise;

        batchPromise = new Promise(resolve => {
            schedule(async () => {
                const codes = Array.from(requestQueue).join(',');
                requestQueue.clear();

                if (!codes) {
                    resolve(null);
                    return;
                }

                try {
                    const response = await httpClient.request({
                        method: 'GET',
                        url: `https://${rapidHost}/latest`,
                        params: {
                            Scheme_Type: 'Open',
                            Scheme_Code: codes
                        },
                        headers: {
                            'x-rapidapi-key': rapidKey,
                            'x-rapidapi-host': rapidHost
                        },
                        timeout: 5000,
                        maxRedirects: 0,
                        maxContentLength: 2 * 1024 * 1024
                    });
                    resolve(Array.isArray(response && response.data) ? response.data : null);
                } catch (error) {
                    console.error('RapidAPI batch request failed:', error.message);
                    resolve(null);
                }
            });
        });

        try {
            return await batchPromise;
        } finally {
            batchPromise = null;
        }
    }

    return { fetchLatest };
}

const defaultRapidapiAdapter = createRapidapiAdapter();

module.exports = {
    createRapidapiAdapter,
    rapidapiAdapter: defaultRapidapiAdapter
};
