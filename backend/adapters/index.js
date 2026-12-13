const { DEFAULT_RAPIDAPI_HOST, SUPPORTED_DATA_ADAPTERS } = require('../config/dataProviders');
const { mfapiAdapter } = require('./mfapiAdapter');
const { rapidapiAdapter } = require('./rapidapiAdapter');
const { createHybridAdapter } = require('./hybridAdapter');
const { ensureCanonical } = require('./normalizeSchemeData');

const hybridAdapter = createHybridAdapter({
    mfapiAdapter,
    rapidapiAdapter
});

const adapters = {
    mfapi: scheme => mfapiAdapter.fetch(scheme),
    hybrid: (scheme, rapidKey, rapidHost) => hybridAdapter.fetch(
        scheme,
        rapidKey,
        rapidHost
    )
};

function createDataAdapterDispatcher({ adaptersMap = adapters } = {}) {
    return async function fetchSchemeDataUsingAdapter(adapterKey, scheme, options = {}) {
        const adapter = adaptersMap[adapterKey];
        if (!adapter) {
            throw new Error(`Unknown data adapter: ${adapterKey}`);
        }

        if (adapterKey === 'hybrid') {
            const normalizedOptions = typeof options === 'string'
                ? { rapidKey: options, rapidHost: arguments[3] || DEFAULT_RAPIDAPI_HOST }
                : options;
            return ensureCanonical(await adapter(
                scheme,
                normalizedOptions.rapidKey,
                normalizedOptions.rapidHost
            ));
        }

        return ensureCanonical(await adapter(scheme));
    };
}

const fetchSchemeDataUsingAdapter = createDataAdapterDispatcher();

module.exports = {
    adapters,
    availableAdapters: SUPPORTED_DATA_ADAPTERS,
    createDataAdapterDispatcher,
    fetchSchemeDataUsingAdapter
};
