const DEFAULT_RAPIDAPI_HOST = 'latest-mutual-fund-nav.p.rapidapi.com';
const SUPPORTED_DATA_ADAPTERS = Object.freeze(['mfapi', 'hybrid']);

function getDataProviderConfig(env = process.env) {
    return {
        rapidApiKey: String(env.RAPIDAPI_KEY || '').trim(),
        rapidApiHost: String(env.RAPIDAPI_HOST || DEFAULT_RAPIDAPI_HOST).trim()
    };
}

function isSupportedDataAdapter(adapter) {
    return SUPPORTED_DATA_ADAPTERS.includes(adapter);
}

module.exports = {
    DEFAULT_RAPIDAPI_HOST,
    SUPPORTED_DATA_ADAPTERS,
    getDataProviderConfig,
    isSupportedDataAdapter
};
