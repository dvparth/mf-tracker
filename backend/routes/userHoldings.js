const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { requireAuth } = require('../middleware/authMiddleware');
const { requireCsrf, requireTrustedOrigin } = require('../middleware/csrf');

const MAX_HOLDINGS_PER_REQUEST = 25;
const MAX_HOLDINGS_PER_USER = 100;
const MAX_AMOUNT = 1_000_000_000_000;
const MAX_UNITS = 1_000_000_000;
const MAX_SCHEME_CODE = 999999999999;

function parsePositiveInteger(value, fieldName) {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed <= 0 || parsed > MAX_SCHEME_CODE) {
        const error = new Error(`${fieldName} must be a positive integer no greater than ${MAX_SCHEME_CODE}`);
        error.status = 400;
        throw error;
    }
    return parsed;
}

function parseBoundedNumber(value, fieldName, maxValue) {
    const parsed = value === undefined || value === null || value === '' ? 0 : Number(value);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > maxValue) {
        const error = new Error(`${fieldName} must be a number between 0 and ${maxValue}`);
        error.status = 400;
        throw error;
    }
    return parsed;
}

function normalizeHolding(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        const error = new Error('holding must be an object');
        error.status = 400;
        throw error;
    }

    return {
        scheme_code: parsePositiveInteger(raw.scheme_code, 'scheme_code'),
        principal: parseBoundedNumber(raw.principal, 'principal', MAX_AMOUNT),
        unit: parseBoundedNumber(raw.unit, 'unit', MAX_UNITS)
    };
}

function sendError(res, error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status >= 500) {
        console.error('[userHoldings] error', error);
        return res.status(500).json({ error: 'Unable to process holdings request.' });
    }
    return res.status(status).json({ error: error.message || 'Invalid holdings request.' });
}

// Get holdings for the logged-in user
router.get('/', requireAuth, async (req, res) => {
    try {
        const user = await User.findOne({ googleId: req.user.id }).lean();
        if (!user) return res.json({ holdings: [] });
        return res.json({ holdings: user.holdings || [] });
    } catch (err) {
        return sendError(res, err);
    }
});

// Merge/add holdings for the logged-in user. Accepts either a single holding or an array.
router.post('/', requireAuth, requireTrustedOrigin, requireCsrf, async (req, res) => {
    try {
        let { holdings } = req.body;
        if (!holdings) return res.status(400).json({ error: 'holdings required' });
        if (!Array.isArray(holdings)) holdings = [holdings];
        if (holdings.length === 0) return res.status(400).json({ error: 'holdings must not be empty' });
        if (holdings.length > MAX_HOLDINGS_PER_REQUEST) {
            return res.status(400).json({ error: `Maximum ${MAX_HOLDINGS_PER_REQUEST} holdings per request.` });
        }
        const normalizedHoldings = holdings.map(normalizeHolding);

        // Ensure user exists (create if missing)
        await User.updateOne({ googleId: req.user.id }, { $setOnInsert: { googleId: req.user.id, email: req.user.email, name: req.user.name } }, { upsert: true });
        const existingUser = await User.findOne({ googleId: req.user.id }).lean();
        const uniqueHoldings = Array.from(
            normalizedHoldings.reduce((byCode, holding) => {
                byCode.set(holding.scheme_code, holding);
                return byCode;
            }, new Map()).values()
        );
        const existingCodes = new Set((existingUser?.holdings || []).map((h) => Number(h.scheme_code)));
        const newCodes = new Set(uniqueHoldings.map((h) => h.scheme_code).filter((code) => !existingCodes.has(code)));
        if ((existingCodes.size + newCodes.size) > MAX_HOLDINGS_PER_USER) {
            return res.status(400).json({ error: `Maximum ${MAX_HOLDINGS_PER_USER} funds can be tracked.` });
        }
        // Update existing holdings first, then atomically push only if the code is absent
        // and the array is below the per-user limit.
        for (const h of uniqueHoldings) {
            const code = h.scheme_code;
            const principal = h.principal;
            const unit = h.unit;
            const updateRes = await User.updateOne(
                { googleId: req.user.id, 'holdings.scheme_code': code },
                { $set: { 'holdings.$.principal': principal, 'holdings.$.unit': unit } }
            );
            if (!updateRes.matchedCount || updateRes.matchedCount === 0) {
                const insertRes = await User.updateOne(
                    {
                        googleId: req.user.id,
                        'holdings.scheme_code': { $ne: code },
                        $expr: { $lt: [{ $size: { $ifNull: ['$holdings', []] } }, MAX_HOLDINGS_PER_USER] }
                    },
                    { $push: { holdings: { scheme_code: code, principal, unit, addedAt: new Date() } } }
                );
                if (!insertRes.modifiedCount) {
                    return res.status(400).json({ error: `Maximum ${MAX_HOLDINGS_PER_USER} funds can be tracked or the scheme already exists.` });
                }
            }
        }

        const user = await User.findOne({ googleId: req.user.id }).lean();
        return res.json({ holdings: user.holdings || [] });
    } catch (err) {
        return sendError(res, err);
    }
});

// Update a single holding by scheme_code
router.put('/:scheme_code', requireAuth, requireTrustedOrigin, requireCsrf, async (req, res) => {
    try {
        const code = parsePositiveInteger(req.params.scheme_code, 'scheme_code');
        const { principal, unit } = req.body;
        if (principal === undefined && unit === undefined) {
            return res.status(400).json({ error: 'principal or unit is required' });
        }

        const principalNum = principal !== undefined ? parseBoundedNumber(principal, 'principal', MAX_AMOUNT) : undefined;
        const unitNum = unit !== undefined ? parseBoundedNumber(unit, 'unit', MAX_UNITS) : undefined;

        const updateRes = await User.updateOne(
            { googleId: req.user.id, 'holdings.scheme_code': code },
            { $set: Object.assign({}, principalNum !== undefined ? { 'holdings.$.principal': principalNum } : {}, unitNum !== undefined ? { 'holdings.$.unit': unitNum } : {}) }
        );
        if (!updateRes.matchedCount || updateRes.matchedCount === 0) {
            await User.updateOne(
                { googleId: req.user.id },
                { $setOnInsert: { googleId: req.user.id, email: req.user.email, name: req.user.name } },
                { upsert: true }
            );
            const insertRes = await User.updateOne(
                {
                    googleId: req.user.id,
                    'holdings.scheme_code': { $ne: code },
                    $expr: { $lt: [{ $size: { $ifNull: ['$holdings', []] } }, MAX_HOLDINGS_PER_USER] }
                },
                { $push: { holdings: { scheme_code: code, principal: principalNum || 0, unit: unitNum || 0, addedAt: new Date() } } }
            );
            if (!insertRes.modifiedCount) {
                return res.status(400).json({ error: `Maximum ${MAX_HOLDINGS_PER_USER} funds can be tracked or the scheme already exists.` });
            }
        }

        const user = await User.findOne({ googleId: req.user.id }).lean();
        if (!user) return res.status(404).json({ error: 'User not found' });
        return res.json({ holdings: user.holdings || [] });
    } catch (err) {
        return sendError(res, err);
    }
});

// Delete a holding by scheme_code
router.delete('/:scheme_code', requireAuth, requireTrustedOrigin, requireCsrf, async (req, res) => {
    try {
        const code = parsePositiveInteger(req.params.scheme_code, 'scheme_code');
        const user = await User.findOneAndUpdate({ googleId: req.user.id }, { $pull: { holdings: { scheme_code: code } } }, { new: true }).lean();
        if (!user) return res.status(404).json({ error: 'User not found' });
        return res.json({ holdings: user.holdings || [] });
    } catch (err) {
        return sendError(res, err);
    }
});

module.exports = router;
