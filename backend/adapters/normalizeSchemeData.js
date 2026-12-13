const MONTHS = {
    jan: '01',
    feb: '02',
    mar: '03',
    apr: '04',
    may: '05',
    jun: '06',
    jul: '07',
    aug: '08',
    sep: '09',
    oct: '10',
    nov: '11',
    dec: '12'
};

function normalizeDate(value) {
    if (!value) return null;

    const stringValue = String(value).trim();
    if (/^\d{2}-\d{2}-\d{4}$/.test(stringValue)) return stringValue;

    const monthNameMatch = stringValue.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
    if (monthNameMatch) {
        const month = MONTHS[monthNameMatch[2].toLowerCase()];
        if (month) {
            return `${monthNameMatch[1].padStart(2, '0')}-${month}-${monthNameMatch[3]}`;
        }
    }

    const isoMatch = stringValue.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
        return `${isoMatch[3]}-${isoMatch[2]}-${isoMatch[1]}`;
    }

    const spaceMatch = stringValue.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
    if (spaceMatch) {
        const month = MONTHS[spaceMatch[2].slice(0, 3).toLowerCase()];
        if (month) {
            return `${String(spaceMatch[1]).padStart(2, '0')}-${month}-${spaceMatch[3]}`;
        }
    }

    const parsedDate = new Date(stringValue);
    if (!Number.isNaN(parsedDate.getTime())) {
        const day = String(parsedDate.getDate()).padStart(2, '0');
        const month = String(parsedDate.getMonth() + 1).padStart(2, '0');
        return `${day}-${month}-${parsedDate.getFullYear()}`;
    }

    return null;
}

function sanitizeNav(value) {
    if (value === undefined || value === null) return null;

    const stringValue = String(value).trim();
    if (!stringValue) return null;

    const cleaned = stringValue.replace(/[^0-9.\-]/g, '');
    return cleaned ? cleaned : null;
}

function ensureCanonical(payload) {
    const safePayload = payload || {};
    const entriesRaw = Array.isArray(safePayload.entries)
        ? safePayload.entries
        : (Array.isArray(safePayload.data) ? safePayload.data : []);

    const entries = entriesRaw.map(entry => {
        const rawDate = entry && (entry.date || entry.Date);
        const rawNav = entry && (
            entry.nav !== undefined
                ? entry.nav
                : (entry.Net_Asset_Value !== undefined
                    ? entry.Net_Asset_Value
                    : (entry.close !== undefined
                        ? entry.close
                        : (entry.Nav !== undefined ? entry.Nav : null)))
        );

        return {
            date: normalizeDate(rawDate),
            nav: sanitizeNav(rawNav)
        };
    }).filter(entry => {
        const nav = Number.parseFloat(entry.nav);
        return Boolean(entry.date) && Number.isFinite(nav) && nav > 0;
    });

    const metaRaw = safePayload.meta || {};
    const meta = {
        scheme_name: metaRaw.scheme_name || metaRaw.name || ''
    };

    return {
        entries,
        meta,
        source: safePayload.source || ''
    };
}

module.exports = {
    ensureCanonical,
    normalizeDate,
    sanitizeNav
};
