// Compatibility wrapper for callers that still import the former monolithic module.
const {
    adapters,
    availableAdapters,
    fetchSchemeDataUsingAdapter
} = require('./index');
const { ensureCanonical } = require('./normalizeSchemeData');

module.exports = {
    fetchSchemeDataUsingAdapter,
    availableAdapters,
    adapters,
    ensureCanonical
};
