const express = require('express');
const { schemeDataService } = require('../services/schemeDataService');

const router = express.Router();
const MAX_SCHEME_CODES = 25;
const MAX_SCHEME_CODE_LENGTH = 12;

function parseSchemeCodes(req) {
    const rawValue = req.params.schemeCode || req.query.schemeCodes || '';
    return String(rawValue)
        .split(/[,\s]+/)
        .map(code => code.trim())
        .filter(Boolean);
}

async function mapWithConcurrency(items, limit, iterator) {
    const results = new Array(items.length);
    let nextIndex = 0;

    async function worker() {
        while (nextIndex < items.length) {
            const currentIndex = nextIndex;
            nextIndex += 1;
            results[currentIndex] = await iterator(items[currentIndex], currentIndex);
        }
    }

    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return results;
}

async function handleSchemeRequest(req, res) {
    const schemeCodes = parseSchemeCodes(req);
    if (!schemeCodes.length) {
        return res.json([]);
    }
    if (schemeCodes.length > MAX_SCHEME_CODES) {
        return res.status(400).json({ error: `Maximum ${MAX_SCHEME_CODES} scheme codes per request.` });
    }

    const results = await mapWithConcurrency(
        schemeCodes,
        5,
        async (schemeCode) => {
            if (!schemeCode || schemeCode.length > MAX_SCHEME_CODE_LENGTH || !/^\d+$/.test(schemeCode)) {
                return { schemeCode, error: 'Invalid scheme code' };
            }

            try {
                const data = await schemeDataService.fetchSchemeData(schemeCode);
                return { schemeCode, source: data.source, data };
            } catch (err) {
                return { schemeCode, error: 'Failed to fetch scheme data' };
            }
        }
    );

    if (results.length === 1) {
        return res.json(results[0]);
    }

    return res.json(results);
}

/**
 * GET /api/mf/hybrid/:schemeCode
 * Legacy alias; provider selection remains server-owned.
 */
router.get('/hybrid/:schemeCode', async (req, res) => {
    return handleSchemeRequest(req, res);
});

/**
 * GET /api/mf
 * Fetch multiple scheme data using the schemeCodes query parameter.
 */
router.get('/', async (req, res) => {
    return handleSchemeRequest(req, res);
});

/**
 * GET /api/mf/:schemeCode
 * Fetch scheme data using the backend-owned provider decision.
 */
router.get('/:schemeCode', async (req, res) => {
    return handleSchemeRequest(req, res);
});

module.exports = router;
