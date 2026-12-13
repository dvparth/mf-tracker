import axios from 'axios';
import { BACKEND_URL } from '../config/env';

// Cache for backend requests to dedupe concurrent calls
const backendRequestCache = new Map();

/**
 * Fetch scheme data from backend API.
 * Supports single scheme or batch multiple schemes.
 * Uses the standard backend endpoint; provider selection is backend-owned.
 * @param {Object|Object[]} schemeOrSchemes - single scheme object or array of scheme objects
 * @returns {Promise<Object|Object[]>} - normalized data from backend (single object or array)
 */
export async function fetchSchemeDataUsingAdapter(schemeOrSchemes) {
    const isArray = Array.isArray(schemeOrSchemes);
    const schemes = isArray ? schemeOrSchemes : [schemeOrSchemes];
    const codes = schemes.map(s => s && s.scheme_code !== undefined && s.scheme_code !== null ? String(s.scheme_code) : '').filter(Boolean);

    if (codes.length === 0) {
        return isArray ? [] : null;
    }

    // Create cache key for the batch
    const cacheKey = codes.sort().join(',');

    if (backendRequestCache.has(cacheKey)) {
        const cachedResults = await backendRequestCache.get(cacheKey);
        if (isArray) return cachedResults;
        const result = cachedResults.find(r => r.schemeCode === codes[0]);
        return result ? result.data : null;
    }

    const backendURL = BACKEND_URL;
    let url;

    if (codes.length === 1) {
        // Single scheme - use path parameter
        const baseUrl = `${backendURL}/api/mf/${codes[0]}`;
        url = baseUrl;
    } else {
        // Multiple schemes - use comma-separated path or query parameter
        const codesStr = codes.join(',');
        if (codesStr.length < 100) { // Use path if not too long
            const baseUrl = `${backendURL}/api/mf/${codesStr}`;
            url = baseUrl;
        } else { // Use query parameter for very long lists
            const baseUrl = `${backendURL}/api/mf?schemeCodes=${codesStr}`;
            url = baseUrl;
        }
    }

    const p = axios.get(url).then(res => {
        const responseData = res.data;

        if (codes.length === 1) {
            // Backend single responses are enveloped as { schemeCode, data }.
            // Normalize to the same array shape used by batch responses.
            if (responseData && typeof responseData === 'object' && ('data' in responseData || 'error' in responseData)) {
                return [{
                    schemeCode: String(responseData.schemeCode || codes[0]),
                    data: responseData.data || null,
                    ...(responseData.error ? { error: responseData.error } : {})
                }];
            }
            return [{ schemeCode: codes[0], data: responseData }];
        } else {
            // Multiple response - already in array format
            return Array.isArray(responseData) ? responseData : [responseData];
        }
    });

    backendRequestCache.set(cacheKey, p);
    try {
        const results = await p;

        // Return single object for single scheme, array for multiple
        if (isArray) {
            return results;
        } else {
            const result = results.find(r => r.schemeCode === codes[0]);
            return result ? result.data : null;
        }
    } catch (err) {
        backendRequestCache.delete(cacheKey);
        throw err;
    }
}
