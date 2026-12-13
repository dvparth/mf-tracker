const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');

const {
    getDataProviderConfig,
    DEFAULT_RAPIDAPI_HOST
} = require('../config/dataProviders');
const {
    ensureCanonical
} = require('../adapters/normalizeSchemeData');
const {
    createMfapiAdapter
} = require('../adapters/mfapiAdapter');
const {
    createRapidapiAdapter
} = require('../adapters/rapidapiAdapter');
const {
    createDataAdapterDispatcher
} = require('../adapters');
const {
    createSchemeDataService
} = require('../services/schemeDataService');
const {
    schemeDataService
} = require('../services/schemeDataService');
const mfRoute = require('../routes/mf');

function mfapiHistory() {
    return {
        entries: [
            { date: '02-10-2025', nav: '120.00' },
            { date: '01-10-2025', nav: '119.00' }
        ],
        meta: { scheme_name: 'Example Fund' },
        source: 'mfapi'
    };
}

test('provider configuration uses the configured host and a stable default', () => {
    assert.deepEqual(
        getDataProviderConfig({ RAPIDAPI_KEY: ' key ', RAPIDAPI_HOST: ' provider.example ' }),
        { rapidApiKey: 'key', rapidApiHost: 'provider.example' }
    );
    assert.equal(
        getDataProviderConfig({}).rapidApiHost,
        DEFAULT_RAPIDAPI_HOST
    );
});

test('scheme data normalization handles provider date and NAV formats', () => {
    const payload = ensureCanonical({
        entries: [
            { Date: '01-Oct-2025', Net_Asset_Value: '₹1,234.50' },
            { Date: '02-Oct-2025', Net_Asset_Value: '0' },
            { Date: '', Net_Asset_Value: '100' }
        ],
        meta: { name: 'Example Fund' },
        source: 'mfapi'
    });

    assert.deepEqual(payload, {
        entries: [{ date: '01-10-2025', nav: '1234.50' }],
        meta: { scheme_name: 'Example Fund' },
        source: 'mfapi'
    });
});

test('mfapi adapter caches concurrent requests for the same scheme', async () => {
    let requestCount = 0;
    const httpClient = {
        get: async () => {
            requestCount += 1;
            return {
                data: {
                    meta: { scheme_name: 'Example Fund' },
                    data: [{ date: '01-10-2025', nav: '100' }]
                }
            };
        }
    };
    const adapter = createMfapiAdapter({ httpClient });

    const [first, second] = await Promise.all([
        adapter.fetch({ scheme_code: '123' }),
        adapter.fetch({ scheme_code: '123' })
    ]);

    assert.equal(requestCount, 1);
    assert.equal(first.source, 'mfapi');
    assert.deepEqual(first, second);
});

test('service without a RapidAPI key fetches only mfapi', async () => {
    const calls = [];
    const service = createSchemeDataService({
        mfapiFetcher: async scheme => {
            calls.push(scheme);
            return mfapiHistory();
        },
        rapidapiFetcher: async () => {
            throw new Error('RapidAPI should not be called');
        },
        configProvider: () => ({ rapidApiKey: '', rapidApiHost: 'host' }),
        logger: { error() {} }
    });

    const payload = await service.fetchSchemeData('123');

    assert.deepEqual(calls, [{ scheme_code: '123' }]);
    assert.equal(payload.source, 'mfapi');
    assert.equal(payload.latestSource, 'mfapi');
    assert.equal(payload.historySource, 'mfapi');
    assert.equal(payload.historyAvailable, true);
});

test('service with a RapidAPI key fetches both providers', async () => {
    const calls = [];
    const service = createSchemeDataService({
        mfapiFetcher: async scheme => {
            calls.push(['mfapi', scheme]);
            return mfapiHistory();
        },
        rapidapiFetcher: async (...args) => {
            calls.push(['rapidapi', ...args]);
            return [{
                Scheme_Code: 123,
                Date: '02-Oct-2025',
                Net_Asset_Value: '120.75'
            }];
        },
        configProvider: () => ({ rapidApiKey: 'key', rapidApiHost: 'host' }),
        logger: { error() {} }
    });

    await service.fetchSchemeData('123');

    assert.deepEqual(calls, [
        ['mfapi', { scheme_code: '123' }],
        ['rapidapi', '123', 'key', 'host']
    ]);
});

test('service uses a newer RapidAPI latest entry and preserves mfapi history', async () => {
    const service = createSchemeDataService({
        mfapiFetcher: async () => mfapiHistory(),
        rapidapiFetcher: async () => [{
            Scheme_Code: 123,
            Date: '03-Oct-2025',
            Net_Asset_Value: '121.50',
            Scheme_Name: 'Rapid Name'
        }],
        configProvider: () => ({ rapidApiKey: 'key', rapidApiHost: 'host' }),
        logger: { error() {} }
    });

    const payload = await service.fetchSchemeData('123');

    assert.deepEqual(payload.entries, [
        { date: '03-10-2025', nav: '121.50' },
        { date: '02-10-2025', nav: '120.00' },
        { date: '01-10-2025', nav: '119.00' }
    ]);
    assert.equal(payload.source, 'rapidapi');
    assert.equal(payload.latestSource, 'rapidapi');
    assert.equal(payload.historySource, 'mfapi');
    assert.equal(payload.historyAvailable, true);
    assert.equal(payload.meta.scheme_name, 'Example Fund');
});

test('service prefers mfapi on an equal latest date', async () => {
    const service = createSchemeDataService({
        mfapiFetcher: async () => mfapiHistory(),
        rapidapiFetcher: async () => [{
            Scheme_Code: 123,
            Date: '02-Oct-2025',
            Net_Asset_Value: '120.75'
        }],
        configProvider: () => ({ rapidApiKey: 'key', rapidApiHost: 'host' }),
        logger: { error() {} }
    });

    const payload = await service.fetchSchemeData('123');

    assert.deepEqual(payload.entries[0], { date: '02-10-2025', nav: '120.00' });
    assert.equal(payload.source, 'mfapi');
    assert.equal(payload.latestSource, 'mfapi');
});

test('service ignores an older RapidAPI latest entry', async () => {
    const service = createSchemeDataService({
        mfapiFetcher: async () => mfapiHistory(),
        rapidapiFetcher: async () => [{
            Scheme_Code: 123,
            Date: '01-Oct-2025',
            Net_Asset_Value: '118.75'
        }],
        configProvider: () => ({ rapidApiKey: 'key', rapidApiHost: 'host' }),
        logger: { error() {} }
    });

    const payload = await service.fetchSchemeData('123');

    assert.deepEqual(payload.entries[0], { date: '02-10-2025', nav: '120.00' });
    assert.equal(payload.source, 'mfapi');
});

test('service compares the maximum mfapi date rather than array position', async () => {
    const service = createSchemeDataService({
        mfapiFetcher: async () => ({
            entries: [
                { date: '01-10-2025', nav: '119.00' },
                { date: '03-10-2025', nav: '121.00' },
                { date: '02-10-2025', nav: '120.00' }
            ],
            meta: { scheme_name: 'Example Fund' },
            source: 'mfapi'
        }),
        rapidapiFetcher: async () => [{
            Scheme_Code: 123,
            Date: '02-Oct-2025',
            Net_Asset_Value: '120.75'
        }],
        configProvider: () => ({ rapidApiKey: 'key', rapidApiHost: 'host' }),
        logger: { error() {} }
    });

    const payload = await service.fetchSchemeData('123');

    assert.deepEqual(payload.entries[0], { date: '03-10-2025', nav: '121.00' });
    assert.equal(payload.source, 'mfapi');
});

test('service ignores invalid or unmatched RapidAPI rows', async () => {
    const service = createSchemeDataService({
        mfapiFetcher: async () => mfapiHistory(),
        rapidapiFetcher: async () => [
            {
                Scheme_Code: 999,
                Date: '03-Oct-2025',
                Net_Asset_Value: '121.50'
            },
            {
                Scheme_Code: 123,
                Date: '03-Oct-2025',
                Net_Asset_Value: ''
            }
        ],
        configProvider: () => ({ rapidApiKey: 'key', rapidApiHost: 'host' }),
        logger: { error() {} }
    });

    const payload = await service.fetchSchemeData('123');

    assert.deepEqual(payload.entries, mfapiHistory().entries);
    assert.equal(payload.source, 'mfapi');
});

test('service returns latest-only RapidAPI data when mfapi fails', async () => {
    const service = createSchemeDataService({
        mfapiFetcher: async () => {
            throw new Error('mfapi unavailable');
        },
        rapidapiFetcher: async () => [{
            Scheme_Code: 123,
            Date: '03-Oct-2025',
            Net_Asset_Value: '121.50',
            Scheme_Name: 'Rapid Name'
        }],
        configProvider: () => ({ rapidApiKey: 'key', rapidApiHost: 'host' }),
        logger: { error() {} }
    });

    const payload = await service.fetchSchemeData('123');

    assert.deepEqual(payload.entries, [{ date: '03-10-2025', nav: '121.50' }]);
    assert.equal(payload.source, 'rapidapi');
    assert.equal(payload.historyAvailable, false);
    assert.equal(payload.historySource, '');
    assert.equal(payload.meta.scheme_name, 'Rapid Name');
});

test('service falls back to mfapi history when RapidAPI fails', async () => {
    const service = createSchemeDataService({
        mfapiFetcher: async () => mfapiHistory(),
        rapidapiFetcher: async () => {
            throw new Error('rapid unavailable');
        },
        configProvider: () => ({ rapidApiKey: 'key', rapidApiHost: 'host' }),
        logger: { error() {} }
    });

    const payload = await service.fetchSchemeData('123');

    assert.deepEqual(payload.entries, mfapiHistory().entries);
    assert.equal(payload.source, 'mfapi');
    assert.equal(payload.historyAvailable, true);
});

test('service rejects when both providers fail', async () => {
    const service = createSchemeDataService({
        mfapiFetcher: async () => {
            throw new Error('mfapi unavailable');
        },
        rapidapiFetcher: async () => {
            throw new Error('rapid unavailable');
        },
        configProvider: () => ({ rapidApiKey: 'key', rapidApiHost: 'host' }),
        logger: { error() {} }
    });

    await assert.rejects(
        service.fetchSchemeData('123'),
        /Failed to fetch scheme data/
    );
});

test('mf route ignores consumer provider parameters and legacy provider alias', async () => {
    const originalFetch = schemeDataService.fetchSchemeData;
    const calls = [];
    schemeDataService.fetchSchemeData = async schemeCode => {
        calls.push(schemeCode);
        return {
            entries: [],
            meta: { scheme_name: 'Example Fund' },
            source: 'mfapi',
            latestSource: 'mfapi',
            historySource: 'mfapi',
            historyAvailable: true
        };
    };

    const app = express();
    app.use('/api/mf', mfRoute);

    try {
        await request(app)
            .get('/api/mf/123?hybrid=true&mode=hybrid')
            .expect(200);
        await request(app)
            .get('/api/mf/hybrid/456')
            .expect(200);
    } finally {
        schemeDataService.fetchSchemeData = originalFetch;
    }

    assert.deepEqual(calls, ['123', '456']);
});

test('adapter dispatcher rejects unknown adapter names', async () => {
    const dispatcher = createDataAdapterDispatcher({
        adaptersMap: { mfapi: async () => ({}) }
    });

    await assert.rejects(
        dispatcher('unknown', { scheme_code: '123' }),
        /Unknown data adapter/
    );
});

test('RapidAPI requests for concurrent schemes are batched', async () => {
    let scheduledCallback;
    let requestOptions;
    const adapter = createRapidapiAdapter({
        schedule: callback => {
            scheduledCallback = callback;
            return 1;
        },
        httpClient: {
            request: async options => {
                requestOptions = options;
                return { data: [] };
            }
        }
    });

    const first = adapter.fetchLatest(['123'], 'key', 'host');
    const second = adapter.fetchLatest(['456'], 'key', 'host');
    await scheduledCallback();
    await Promise.all([first, second]);

    assert.equal(requestOptions.params.Scheme_Code, '123,456');
    assert.equal(requestOptions.headers['x-rapidapi-key'], 'key');
});

