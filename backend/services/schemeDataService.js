const { getDataProviderConfig } = require('../config/dataProviders');
const { mfapiAdapter } = require('../adapters/mfapiAdapter');
const { rapidapiAdapter } = require('../adapters/rapidapiAdapter');
const { ensureCanonical } = require('../adapters/normalizeSchemeData');

function compareCanonicalDates(left, right) {
    const parse = value => {
        const match = String(value || '').match(/^(\d{2})-(\d{2})-(\d{4})$/);
        if (!match) return null;
        return Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
    };

    const leftValue = parse(left);
    const rightValue = parse(right);
    if (leftValue === null || rightValue === null) return null;
    return leftValue - rightValue;
}

function latestEntry(entries) {
    return entries.reduce((latest, entry) => {
        if (!latest) return entry;
        const comparison = compareCanonicalDates(entry.date, latest.date);
        return comparison !== null && comparison > 0 ? entry : latest;
    }, null);
}

function sortLatestFirst(entries) {
    return [...entries].sort((left, right) => {
        const comparison = compareCanonicalDates(left.date, right.date);
        return comparison === null ? 0 : -comparison;
    });
}

function findRapidApiCandidate(response, schemeCode) {
    if (!Array.isArray(response)) return null;

    const code = Number(schemeCode);
    const found = response.find(item => Number(item.Scheme_Code) === code);
    if (!found) return null;

    const payload = ensureCanonical({
        entries: [{
            date: found.Date,
            nav: String(found.Net_Asset_Value)
        }]
    });

    return {
        entry: payload.entries[0] || null,
        schemeName: found.Scheme_Name || ''
    };
}

function createSchemeDataService({
    mfapiFetcher = scheme => mfapiAdapter.fetch(scheme),
    rapidapiFetcher = (schemeCode, key, host) => rapidapiAdapter.fetchLatest(
        [schemeCode],
        key,
        host
    ),
    configProvider = getDataProviderConfig,
    normalize = ensureCanonical,
    logger = console
} = {}) {
    async function fetchSchemeData(schemeCode) {
        const scheme = { scheme_code: schemeCode };
        const { rapidApiKey, rapidApiHost } = configProvider();
        const providers = [
            Promise.resolve().then(() => mfapiFetcher(scheme))
        ];

        if (rapidApiKey) {
            providers.push(
                Promise.resolve().then(() => rapidapiFetcher(
                    schemeCode,
                    rapidApiKey,
                    rapidApiHost
                ))
            );
        }

        const results = await Promise.allSettled(providers);
        const mfapiResult = results[0];
        const rapidapiResult = rapidApiKey ? results[1] : null;

        if (mfapiResult.status === 'rejected') {
            logger.error('mfapi fetch failed:', mfapiResult.reason.message);
        }
        if (rapidapiResult && rapidapiResult.status === 'rejected') {
            logger.error('RapidAPI fetch failed:', rapidapiResult.reason.message);
        }

        const mfapiPayload = mfapiResult.status === 'fulfilled'
            ? normalize(mfapiResult.value)
            : null;
        const rapidapiCandidate = rapidapiResult && rapidapiResult.status === 'fulfilled'
            ? findRapidApiCandidate(rapidapiResult.value, schemeCode)
            : null;

        if (!mfapiPayload && !rapidapiCandidate) {
            const error = new Error('Failed to fetch scheme data');
            error.cause = {
                mfapi: mfapiResult.status === 'rejected' ? mfapiResult.reason : null,
                rapidapi: rapidapiResult && rapidapiResult.status === 'rejected'
                    ? rapidapiResult.reason
                    : null
            };
            throw error;
        }

        const mfapiEntries = mfapiPayload
            ? sortLatestFirst(mfapiPayload.entries)
            : [];
        const mfapiLatest = latestEntry(mfapiEntries);
        const rapidapiLatest = rapidapiCandidate && rapidapiCandidate.entry;
        const rapidapiIsNewer = rapidapiLatest && mfapiLatest
            ? compareCanonicalDates(rapidapiLatest.date, mfapiLatest.date) > 0
            : Boolean(rapidapiLatest && !mfapiLatest);

        let entries = mfapiEntries;
        let latestSource = 'mfapi';
        let meta = mfapiPayload && mfapiPayload.meta
            ? mfapiPayload.meta
            : { scheme_name: '' };

        if (rapidapiIsNewer) {
            entries = [
                rapidapiLatest,
                ...mfapiEntries.filter(entry => entry.date !== rapidapiLatest.date)
            ];
            latestSource = 'rapidapi';
        }

        if (!meta.scheme_name && rapidapiCandidate) {
            meta = { scheme_name: rapidapiCandidate.schemeName || '' };
        }

        const historyAvailable = mfapiEntries.length > 0;
        const normalizedPayload = normalize({
            entries,
            meta,
            source: latestSource
        });
        return {
            ...normalizedPayload,
            latestSource,
            historySource: historyAvailable ? 'mfapi' : '',
            historyAvailable
        };
    }

    return { fetchSchemeData };
}

const schemeDataService = createSchemeDataService();

module.exports = {
    createSchemeDataService,
    schemeDataService
};
