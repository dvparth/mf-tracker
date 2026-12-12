import React, { useEffect, useState, useRef } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import Button from '@mui/material/Button';
import LoadingButton from './LoadingButton';
import Tooltip from '@mui/material/Tooltip';
import RefreshIcon from '@mui/icons-material/Refresh';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import Typography from '@mui/material/Typography';
import Chip from '@mui/material/Chip';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import TipsAndUpdatesOutlinedIcon from '@mui/icons-material/TipsAndUpdatesOutlined';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutline';
import Accordion from '@mui/material/Accordion';
import AccordionDetails from '@mui/material/AccordionDetails';
import AccordionSummary from '@mui/material/AccordionSummary';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { Suspense } from 'react';
import BackToTop from './BackToTop';
import { parseDMY, formatDMY, findNearestEntry, monthLabelShort, formatFundName, formatCurrency } from '../utils/formatters';
import { fetchSchemeDataUsingAdapter } from '../adapters/mfAdapters';
import SectionCard from './ui/SectionCard';
import DonutChart from './ui/DonutChart';
import InsightCard from './ui/InsightCard';
import InfoTooltip from './ui/InfoTooltip';
import { BACKEND_URL } from '../config/env';

function getLargestFundAllocation(rows, totals) {
    const validRows = rows.filter((row) => Number.isFinite(row.marketValue) && row.marketValue > 0);
    const largest = validRows.slice().sort((a, b) => b.marketValue - a.marketValue)[0];
    const largestPct = largest && totals.marketValue ? (largest.marketValue / totals.marketValue) * 100 : 0;
    const concentration = largestPct >= 45 ? 'High'
        : largestPct >= 30 ? 'Moderate' : 'Below reference';
    const tone = largestPct >= 45 ? 'warning' : 'primary';
    return { largestPct, largest, concentration, tone };
}

export function getPreviousNavMovement(rows) {
    const rowsWithPreviousNav = rows.filter((row) => (
        Number.isFinite(row.prevDelta)
        && Number.isFinite(row.hist?.[0]?.marketValue)
        && Boolean(row.hist?.[0]?.date)
    ));
    const previousDates = new Set(rowsWithPreviousNav.map((row) => row.hist[0].date));
    const currentDates = new Set(rows.map((row) => row.latestDate).filter(Boolean));
    const previousValue = rowsWithPreviousNav.reduce((sum, row) => sum + row.hist[0].marketValue, 0);
    const hasComparableDates = rows.length > 0
        && rowsWithPreviousNav.length === rows.length
        && previousDates.size === 1
        && currentDates.size === 1
        && rows.every((row) => Boolean(row.latestDate));
    const change = rowsWithPreviousNav.reduce((sum, row) => sum + row.prevDelta, 0);
    const changePct = hasComparableDates && previousValue > 0
        ? Math.round((change / previousValue) * 10_000) / 100
        : null;

    return {
        prevDelta: change,
        prevDeltaPct: changePct,
        previousNavCount: rowsWithPreviousNav.length,
        previousNavDate: hasComparableDates ? [...previousDates][0] : null,
    };
}

function buildTakeaways(rows, totals, allocationSummary) {
    const takeaways = [];
    const rowsByProfit = rows.filter((row) => Number.isFinite(row.profit)).sort((a, b) => b.profit - a.profit);
    const best = rowsByProfit[0];
    const worst = rowsByProfit[rowsByProfit.length - 1];
    if (totals.previousNavCount > 0) {
        const period = totals.previousNavDate
            ? `since the shared previous NAV date (${totals.previousNavDate})`
            : 'across each fund’s previous available NAV; observation dates may differ';
        takeaways.push({
            tone: totals.prevDelta >= 0 ? 'positive' : 'caution',
            title: 'Aggregate NAV movement',
            text: `${formatCurrency(totals.prevDelta)} net movement ${period}.`
        });
    }
    if (allocationSummary.largest) {
        const highAllocation = allocationSummary.largestPct >= 45;
        takeaways.push({
            tone: highAllocation ? 'caution' : 'neutral',
            title: highAllocation ? 'One fund has a high allocation' : 'Largest fund allocation',
            text: `${formatFundName(allocationSummary.largest.scheme_name)} is ${allocationSummary.largestPct.toFixed(1)}% of your portfolio.`
        });
    }
    if (best && worst && best.scheme_code !== worst.scheme_code) {
        takeaways.push({
            tone: 'neutral',
            title: 'Top and bottom performers are visible',
            text: `${formatFundName(best.scheme_name)} leads by gain/loss; ${formatFundName(worst.scheme_name)} is currently the weakest by gain/loss.`
        });
    }
    return takeaways.slice(0, 3);
}

function pickLatestDMYDate(rows) {
    return rows.reduce((latest, row) => {
        if (!row.latestDate) return latest;
        const rowDate = parseDMY(row.latestDate);
        const latestDate = latest ? parseDMY(latest) : null;
        if (!rowDate) return latest;
        if (!latestDate || rowDate.getTime() > latestDate.getTime()) return row.latestDate;
        return latest;
    }, null);
}

const SummaryCard = React.lazy(() => import('./SummaryCard'));
const SchemeAccordion = React.lazy(() => import('./SchemeAccordion'));

export default function MFTracker({ user, demo = false }) {
    const [rows, setRows] = useState([]);
    const [navFetchedAt, setNavFetchedAt] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    // Visible count for progressive rendering (declare with other hooks)
    const [visibleCount, setVisibleCount] = useState(8);
    // UI state for scrolling helpers (declare before any early returns)
    const topRef = useRef(null);
    const latestPortfolioStateRef = useRef(null);
    const [aiInsight, setAiInsight] = useState(null);
    const [aiLoading, setAiLoading] = useState(false);
    const [aiRefreshing, setAiRefreshing] = useState(false);
    const [aiError, setAiError] = useState(null);
    const [aiExpanded, setAiExpanded] = useState(false);


    // Adapter selection is now handled by VITE_DATA_ADAPTER env var in mfAdapters.js

    const [manualLoading, setManualLoading] = useState(false);

    const fetchAIInsight = async (portfolioState, { refresh = false } = {}) => {
        if (!portfolioState) return;
        setAiError(null);
        if (refresh) {
            setAiRefreshing(true);
        } else {
            setAiLoading(true);
        }

        try {
            const backend = BACKEND_URL;
            const requestBody = {
                portfolio: portfolioState,
                ...(refresh ? { refresh: true } : {})
            };
            const response = await fetch(`${backend}/api/portfolioInsight`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify(requestBody)
            });
            if (response.ok) {
                const data = await response.json();
                setAiInsight(data);
            } else {
                const errorData = await response.json().catch(() => ({}));
                const retryAfterSeconds = Number(
                    errorData.retryAfterSeconds || response.headers?.get?.('Retry-After')
                );
                const rateLimited = response.status === 429;
                const errorMessage = rateLimited
                    ? (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
                        ? `Please try again in about ${Math.ceil(retryAfterSeconds)} seconds.`
                        : 'Please try again shortly.')
                    : errorData.message || errorData.error || 'Failed to load AI summary';

                setAiError({ message: errorMessage, rateLimited });
            }
        } catch {
            setAiError({ message: 'Error loading AI summary', rateLimited: false });
        } finally {
            setAiLoading(false);
            setAiRefreshing(false);
        }
    };

    const load = async () => {
        setLoading(true);
        setError(null);
        try {
            // Load user's tracked holdings and fetch NAVs using adapters. Do not call /schemes here.
            const backend = BACKEND_URL;
            const holdingsPath = demo ? '/demo/holdings' : '/user/holdings';
            const holdingsRes = await fetch(`${backend}${holdingsPath}`, { credentials: 'include' });
            if (!holdingsRes.ok) {
                throw new Error(demo ? 'Demo portfolio is not available yet.' : 'Unable to load holdings.');
            }
            const userHoldings = (await holdingsRes.json().catch(() => ({ holdings: [] }))).holdings || [];
            // Build the tracked list from user holdings; adapter metadata (meta.scheme_name) will be used when available.
            const tracked = userHoldings.map(h => ({ scheme_code: h.scheme_code, principal: h.principal || 0, unit: h.unit || 0 }));
            if (!tracked.length) {
                setRows([]);
                setNavFetchedAt(null);
                return;
            }
            // fetch through adapter(s) to keep MFTracker decoupled from API shape
            const results = await fetchSchemeDataUsingAdapter(tracked);
            // Create a lookup map for results by schemeCode (results may be in different order)
            const resultsMap = {};
            const safeResults = Array.isArray(results) ? results : [];
            safeResults.forEach(result => {
                if (result && result.schemeCode) {
                    resultsMap[result.schemeCode] = result;
                }
            });
            const processedResults = tracked.map((s) => {
                const result = resultsMap[s.scheme_code];
                if (result && !result.error) {
                    // adapter guarantees canonical shape: { entries: [{date, nav}], meta: { scheme_name } }
                    const payload = result.data || { entries: [], meta: { scheme_name: '' } };
                    const entries = (Array.isArray(payload.entries) ? payload.entries : []).filter((entry) => {
                        const nav = Number.parseFloat(entry && entry.nav);
                        return Boolean(entry && entry.date) && Number.isFinite(nav) && nav > 0;
                    });
                    // Use the first valid entry, including if a cached response has a blank leading row.
                    let nav0 = entries[0] && entries[0].nav ? Number.parseFloat(entries[0].nav) : null;
                    let nav1 = entries[1] && entries[1].nav ? Number.parseFloat(entries[1].nav) : null;
                    let nav2 = entries[2] && entries[2].nav ? Number.parseFloat(entries[2].nav) : null;
                    if (!Number.isFinite(nav0)) nav0 = null;
                    if (!Number.isFinite(nav1)) nav1 = null;
                    if (!Number.isFinite(nav2)) nav2 = null;
                    const mv0 = (nav0 !== null) ? nav0 * s.unit : null;
                    const mv1 = (nav1 !== null) ? nav1 * s.unit : null;
                    const mv2 = (nav2 !== null) ? nav2 * s.unit : null;
                    const profit = (mv0 !== null && Number.isFinite(mv0)) ? (mv0 - s.principal) : null;
                    const prevDelta = (mv0 !== null && mv1 !== null && Number.isFinite(mv0) && Number.isFinite(mv1)) ? (mv0 - mv1) : null;
                    const latestDate = entries[0] && entries[0].date ? entries[0].date : null;
                    const schemeName = (payload.meta && payload.meta.scheme_name) ? payload.meta.scheme_name : `Code ${s.scheme_code}`;
                    return {
                        scheme_code: s.scheme_code,
                        scheme_name: schemeName,
                        principal: s.principal,
                        unit: s.unit,
                        // ensure numeric fields are either finite numbers or null
                        nav: nav0 !== null && Number.isFinite(nav0) ? nav0 : null,
                        marketValue: mv0 !== null && Number.isFinite(mv0) ? mv0 : null,
                        profit: profit !== null && Number.isFinite(profit) ? profit : null,
                        prevDelta: prevDelta !== null && Number.isFinite(prevDelta) ? prevDelta : null,
                        hist: [{ date: entries[1] && entries[1].date ? entries[1].date : null, nav: nav1, marketValue: mv1 }, { date: entries[2] && entries[2].date ? entries[2].date : null, nav: nav2, marketValue: mv2 }],
                        entries,
                        latestDate,
                    };
                }
                return {
                    scheme_code: s.scheme_code,
                    scheme_name: `Code ${s.scheme_code}`,
                    principal: s.principal,
                    unit: s.unit,
                    nav: null,
                    marketValue: null,
                    profit: null,
                    prevDelta: null,
                    hist: [{ date: null, nav: null, marketValue: null }, { date: null, nav: null, marketValue: null }],
                    entries: [],
                    latestDate: null,
                };
            });
            setRows(processedResults);
            setNavFetchedAt(new Date().toISOString());
        } catch (err) {
            setError(err.message || 'Failed to load');
        } finally {
            setLoading(false);
        }
    };

    // Fetch AI summary after data is loaded
    useEffect(() => {
        if (!loading && !error && rows.length > 0) {
            // Compute portfolio state here since it's after data load
            const latestDate = pickLatestDMYDate(rows);
            let monthTargets = [null, null, null];
            if (latestDate) {
                const base = parseDMY(latestDate);
                if (base) {
                    monthTargets = [1, 2, 3].map(i => {
                        const d = new Date(base.getTime());
                        d.setMonth(d.getMonth() - i);
                        return d;
                    });
                }
            }
            const rowsWithMonths = rows.map(r => {
                const entries = r.entries || [];
                const months = monthTargets.map(t => {
                    if (!t) return { date: null, marketValue: null };
                    const found = findNearestEntry(entries, t);
                    if (!found || (found.nav === undefined || found.nav === null)) return { date: null, marketValue: null };
                    const nav = parseFloat(found.nav);
                    const mv = (Number.isFinite(nav) && r.unit) ? (nav * r.unit) : null;
                    return { date: found.date, marketValue: mv };
                });
                return { ...r, months };
            });
            const totals = rowsWithMonths.reduce((acc, r) => {
                acc.principal += Number(r.principal || 0);
                acc.marketValue += Number(r.marketValue || 0);
                acc.profit += Number(r.profit || 0);
                acc.prevDelta += Number(r.prevDelta || 0);
                acc.month1 += Number((r.months && r.months[0] && r.months[0].marketValue) || 0);
                acc.month2 += Number((r.months && r.months[1] && r.months[1].marketValue) || 0);
                acc.month3 += Number((r.months && r.months[2] && r.months[2].marketValue) || 0);
                return acc;
            }, { principal: 0, marketValue: 0, profit: 0, prevDelta: 0, month1: 0, month2: 0, month3: 0 });
            Object.assign(totals, getPreviousNavMovement(rowsWithMonths));
            const sortedRows = rowsWithMonths.slice().sort((a, b) => {
                const av = Number.isFinite(a.marketValue) ? a.marketValue : -Infinity;
                const bv = Number.isFinite(b.marketValue) ? b.marketValue : -Infinity;
                return bv - av;
            });
            const portfolioState = {
                portfolio: {
                    currentValue: Number.isFinite(totals.marketValue) ? totals.marketValue : null,
                    investedAmount: Number.isFinite(totals.principal) ? totals.principal : null,
                    totalProfitLoss: Number.isFinite(totals.profit) ? totals.profit : null,
                    oneDayChange: totals.previousNavDate ? totals.prevDelta : null,
                    oneDayChangePct: totals.prevDeltaPct,
                    latestDate,
                    fetchedAt: navFetchedAt,
                },
                schemes: sortedRows.map((r) => ({
                    scheme_code: r.scheme_code,
                    scheme_name: r.scheme_name,
                    principal: Number.isFinite(r.principal) ? r.principal : null,
                    unit: Number.isFinite(r.unit) ? r.unit : null,
                    currentNav: Number.isFinite(r.nav) ? r.nav : null,
                    marketValue: Number.isFinite(r.marketValue) ? r.marketValue : null,
                    profit: Number.isFinite(r.profit) ? r.profit : null,
                    oneDayChange: Number.isFinite(r.prevDelta) ? r.prevDelta : null,
                    oneDayChangePct: (r.hist && r.hist[0] && Number.isFinite(r.hist[0].marketValue) && r.hist[0].marketValue > 0 && Number.isFinite(r.prevDelta)) ? (r.prevDelta / r.hist[0].marketValue) * 100 : null,
                    latestDate: r.latestDate || null,
                }))
            };
            latestPortfolioStateRef.current = portfolioState;
            if (!demo) {
                fetchAIInsight(portfolioState);
            }
        }
    }, [loading, error, rows, navFetchedAt, demo]);

    // Schedule the expensive data fetch during idle time so the browser can
    // paint the initial UI faster. Falls back to a short timeout if
    // requestIdleCallback isn't available.
    useEffect(() => {
        let idleId = null;
        let timeoutId = null;
        const run = () => { load(); };
        if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
            idleId = window.requestIdleCallback(run, { timeout: 300 });
        } else {
            // Small delay to allow initial paint and avoid blocking the main thread
            timeoutId = window.setTimeout(run, 200);
        }
        return () => {
            if (idleId && typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
                window.cancelIdleCallback(idleId);
            }
            if (timeoutId) window.clearTimeout(timeoutId);
        };
    }, []);

    // ...existing code...

    const scrollToTop = () => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    // We'll compute totals after we derive per-row month values (rowsWithMonths)

    if (loading) {
        return (
            <Box sx={{ maxWidth: 1180, mx: 'auto', px: { xs: 2, sm: 3 }, py: 3 }}>
                <Box sx={{ display: 'flex', justifyContent: 'center', mb: 2 }}>
                    <CircularProgress aria-label="Loading portfolio" size={28} />
                </Box>
                <Skeleton variant="rounded" height={220} sx={{ borderRadius: 3, mb: 2 }} />
                <Skeleton variant="rounded" height={140} sx={{ borderRadius: 3, mb: 2 }} />
                <Skeleton variant="rounded" height={80} sx={{ borderRadius: 2, mb: 1 }} />
                <Skeleton variant="rounded" height={80} sx={{ borderRadius: 2 }} />
            </Box>
        );
    }

    if (error) {
        return (
            <Box sx={{ maxWidth: 1180, mx: 'auto', px: { xs: 2, sm: 3 }, py: 3 }}>
                <Typography color="error">Error: {error}</Typography>
                <Button startIcon={<RefreshIcon />} onClick={() => load()} sx={{ mt: 2 }}>Retry</Button>
            </Box>
        );
    }

    if (!rows.length) {
        return (
            <Box component="main" sx={{ maxWidth: 900, mx: 'auto', px: { xs: 2, sm: 3 }, py: { xs: 4, sm: 6 } }}>
                <SectionCard title="Build your portfolio dashboard" eyebrow="No funds added yet">
                    <Box sx={{ textAlign: 'center', py: { xs: 2, sm: 3 } }}>
                        <Box sx={{ width: 58, height: 58, borderRadius: 3, bgcolor: 'primary.main', color: 'primary.contrastText', display: 'grid', placeItems: 'center', mx: 'auto', mb: 2 }}>
                            <AddCircleOutlineIcon />
                        </Box>
                        <Typography sx={{ fontSize: { xs: 22, sm: 28 }, fontWeight: 950, lineHeight: 1.12 }}>
                            Add your first fund to see your portfolio clearly.
                        </Typography>
                        <Typography sx={{ color: 'text.secondary', mt: 1, maxWidth: 560, mx: 'auto' }}>
                            Search by mutual fund name, add your invested amount or units, and MF Snapshot will prepare your private dashboard.
                        </Typography>
                        <Button variant="contained" size="large" sx={{ mt: 2.5 }} onClick={() => window.location.assign('/holdings')} startIcon={<AddCircleOutlineIcon />}>
                            Add funds
                        </Button>
                    </Box>
                </SectionCard>
            </Box>
        );
    }

    const latestDate = pickLatestDMYDate(rows);

    // compute target dates relative to latestDate: 1,2,3 months back
    let monthTargets = [null, null, null];
    if (latestDate) {
        const base = parseDMY(latestDate);
        if (base) {
            monthTargets = [1, 2, 3].map(i => {
                const d = new Date(base.getTime());
                d.setMonth(d.getMonth() - i);
                return d;
            });
        }
    }

    const month1Label = monthTargets[0] ? monthLabelShort(formatDMY(monthTargets[0])) : '';
    const month2Label = monthTargets[1] ? monthLabelShort(formatDMY(monthTargets[1])) : '';
    const month3Label = monthTargets[2] ? monthLabelShort(formatDMY(monthTargets[2])) : '';

    // Derive per-row month values (nearest NAV to each month target)
    const rowsWithMonths = rows.map(r => {
        const entries = r.entries || [];
        const months = monthTargets.map(t => {
            if (!t) return { date: null, marketValue: null };
            const found = findNearestEntry(entries, t);
            if (!found || (found.nav === undefined || found.nav === null)) return { date: null, marketValue: null };
            const nav = parseFloat(found.nav);
            const mv = (Number.isFinite(nav) && r.unit) ? (nav * r.unit) : null;
            return { date: found.date, marketValue: mv };
        });
        return { ...r, months };
    });

    // totals computed from rowsWithMonths
    const totals = rowsWithMonths.reduce((acc, r) => {
        acc.principal += Number(r.principal || 0);
        acc.marketValue += Number(r.marketValue || 0);
        acc.profit += Number(r.profit || 0);
        acc.prevDelta += Number(r.prevDelta || 0);
        acc.month1 += Number((r.months && r.months[0] && r.months[0].marketValue) || 0);
        acc.month2 += Number((r.months && r.months[1] && r.months[1].marketValue) || 0);
        acc.month3 += Number((r.months && r.months[2] && r.months[2].marketValue) || 0);
        return acc;
    }, { principal: 0, marketValue: 0, profit: 0, prevDelta: 0, month1: 0, month2: 0, month3: 0 });
    Object.assign(totals, getPreviousNavMovement(rowsWithMonths));

    // sort rows by marketValue descending for display (null/invalid marketValues go last)
    const sortedRows = rowsWithMonths.slice().sort((a, b) => {
        const av = Number.isFinite(a.marketValue) ? a.marketValue : -Infinity;
        const bv = Number.isFinite(b.marketValue) ? b.marketValue : -Infinity;
        return bv - av;
    });

    // Progressive rendering: only render a subset of accordions initially to
    // reduce JS work and improve Total Blocking Time. User can expand to load more.
    const visibleRows = sortedRows.slice(0, visibleCount);
    const topAllocationRows = sortedRows
        .filter((row) => Number.isFinite(row.marketValue) && row.marketValue > 0)
        .slice(0, 5);

    const aiCards = Array.isArray(aiInsight?.cards) ? aiInsight.cards : [];
    const schemeNameMap = sortedRows.reduce((acc, row) => {
        acc[String(row.scheme_code)] = row.scheme_name;
        return acc;
    }, {});
    const formatRelatedSchemeName = (schemeCode) => {
        const rawName = schemeNameMap[String(schemeCode)];
        if (!rawName) return `Code ${schemeCode}`;
        return formatFundName(rawName);
    };
    const allocationItems = topAllocationRows.map((row) => ({
        label: formatFundName(row.scheme_name),
        value: row.marketValue
    }));
    const allocationSummary = getLargestFundAllocation(sortedRows, totals);
    const takeaways = buildTakeaways(sortedRows, totals, allocationSummary);




    return (
        <>
            <a className="skip-link" href="#summary-card">Skip to summary</a>
            <Box component="main" aria-label="mutual-fund-tracker" ref={topRef} sx={(t) => ({
                px: { xs: 2, sm: 3 },
                py: { xs: 2.5, sm: 3 },
                maxWidth: 1240,
                mx: 'auto'
            })}>
                <Box component="header" sx={{ display: 'flex', justifyContent: 'space-between', alignItems: { xs: 'flex-start', sm: 'center' }, gap: 2, mb: 2.25, flexDirection: { xs: 'column', sm: 'row' } }}>
                    <Box>
                        <Chip label="Portfolio intelligence" size="small" sx={{ fontWeight: 680, mb: 1, bgcolor: 'rgba(49,87,216,0.08)', color: 'primary.dark' }} />
                        <Typography component="h1" sx={{ color: 'text.primary', fontWeight: 780, fontSize: { xs: 27, sm: 35 }, lineHeight: 1.08, letterSpacing: 0 }}>
                            {user?.name ? `${user.name}'s portfolio` : 'Portfolio dashboard'}
                        </Typography>
                        <Typography component="p" sx={{ color: 'text.secondary', fontWeight: 450, fontSize: { xs: 14, sm: 15.5 }, mt: 0.75, maxWidth: 660 }}>
                            {demo ? 'A read-only sample built with real mutual fund NAV data. Sign in to add and edit your own funds.' : 'A calm view of fund allocation, NAV movement, and fund-level signals.'}
                        </Typography>
                    </Box>
                    <Box role="group" aria-label="dashboard controls" sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                        {demo ? (
                            <Button variant="contained" size="small" onClick={() => window.location.assign('/login')}>
                                Sign in to edit
                            </Button>
                        ) : null}
                        <Tooltip title="Refresh">
                            <LoadingButton aria-label="Refresh data" onClick={() => { setManualLoading(true); load().finally(() => setManualLoading(false)); }} startIcon={<RefreshIcon />} size="small" loading={manualLoading}>Refresh</LoadingButton>
                        </Tooltip>
                    </Box>
                </Box>

                {demo ? (
                    <SectionCard title="Demo portfolio" eyebrow="Read-only sample" sx={{ mb: 2 }} variant="quiet">
                        <Typography sx={{ color: 'text.secondary', fontSize: 14.5, lineHeight: 1.55 }}>
                            This public demo uses a seeded MongoDB user with real Indian mutual fund scheme codes and live NAV data. Visitors cannot edit it, but signed-in users can add, update, and remove funds in their own private dashboard.
                        </Typography>
                    </SectionCard>
                ) : null}



                <Suspense fallback={<Box sx={{ display: 'flex', justifyContent: 'center', p: 2 }}><CircularProgress size={28} /></Box>}>
                    <SummaryCard id="summary-card" totals={totals} latestDate={latestDate} month1Label={month1Label} month2Label={month2Label} month3Label={month3Label} />
                </Suspense>

                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '0.82fr 1.18fr' }, gap: 2, mb: 2 }}>
                    <SectionCard title="Fund Allocation" eyebrow="At a glance" variant="tinted">
                        <Box sx={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: 2, alignItems: 'center' }}>
                            <Box sx={(theme) => ({
                                width: 92,
                                height: 92,
                                borderRadius: '50%',
                                display: 'grid',
                                placeItems: 'center',
                                background: `conic-gradient(${theme.palette[allocationSummary.tone].main} ${Math.min(100, Math.max(0, allocationSummary.largestPct)) * 3.6}deg, ${theme.palette.divider} 0deg)`,
                                boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.8)'
                            })}>
                                <Box sx={{ width: 68, height: 68, borderRadius: '50%', bgcolor: '#fff', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
                                    <Box>
                                        <Typography sx={{ fontSize: 21, fontWeight: 760, lineHeight: 1 }}>{allocationSummary.largestPct.toFixed(1)}%</Typography>
                                        <Typography sx={{ fontSize: 10, color: 'text.secondary', fontWeight: 650 }}>allocation</Typography>
                                    </Box>
                                </Box>
                            </Box>
                            <Box>
                                <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75, flexWrap: 'wrap' }}>
                                    <Typography sx={{ fontSize: 18, fontWeight: 760 }}>Largest fund allocation</Typography>
                                    <InfoTooltip title="The 30% and 45% reference points describe a single fund's share of current portfolio value. They do not measure diversification, underlying holdings, or fund overlap." ariaLabel="Fund allocation explanation" size={15} />
                                </Stack>
                                <Typography sx={{ color: 'text.secondary', fontSize: 13.5, lineHeight: 1.55 }}>
                                    {allocationSummary.largest ? `${formatFundName(allocationSummary.largest.scheme_name)} represents ${allocationSummary.largestPct.toFixed(1)}% of current portfolio value. ` : 'Fund allocation is unavailable. '}
                                    This is a fund-allocation measure only; it does not establish diversification or underlying stock or sector exposure.
                                </Typography>
                                <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', mt: 1.25 }}>
                                    <Chip size="small" label={`${allocationSummary.concentration} fund allocation`} sx={{ fontWeight: 650 }} />
                                </Box>
                            </Box>
                        </Box>
                    </SectionCard>

                    <SectionCard title="Key Takeaways" eyebrow="What changed" action={<TipsAndUpdatesOutlinedIcon color="primary" />} variant="quiet">
                        <Box sx={{ display: 'grid', gap: 1 }}>
                            {takeaways.map((item) => {
                                const color = item.tone === 'positive' ? 'success.main' : item.tone === 'caution' ? 'warning.main' : 'primary.main';
                                const Icon = item.tone === 'positive' ? TrendingUpIcon : item.tone === 'caution' ? WarningAmberIcon : InfoOutlinedIcon;
                                return (
                                    <Box key={item.title} sx={(theme) => ({ display: 'grid', gridTemplateColumns: '30px minmax(0, 1fr)', gap: 1.1, py: 1.05, borderBottom: `1px solid ${theme.palette.divider}`, '&:last-of-type': { borderBottom: 0 } })}>
                                        <Box sx={{ color, display: 'grid', placeItems: 'center' }}><Icon fontSize="small" /></Box>
                                        <Box>
                                            <Typography sx={{ fontSize: 14, fontWeight: 720 }}>{item.title}</Typography>
                                            <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.2 }}>{item.text}</Typography>
                                        </Box>
                                    </Box>
                                );
                            })}
                        </Box>
                    </SectionCard>
                </Box>

                {allocationItems.length ? (
                    <SectionCard title="Portfolio Allocation" eyebrow="Where your money is invested" sx={{ mb: 2 }} variant="tinted">
                        <DonutChart items={allocationItems} total={totals.marketValue} centerLabel="Total value" centerValue={formatCurrency(totals.marketValue, { compact: true })} />
                    </SectionCard>
                ) : null}

                {/* AI Summary Section */}
                <Box sx={{ mb: 1.25 }}>
                    <SectionCard
                        title={<Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}><AutoAwesomeIcon fontSize="small" /> AI Insights</Box>}
                        eyebrow="Plain-English review"
                        action={demo ? null : (
                            <LoadingButton
                                aria-label="Refresh AI insights"
                                onClick={() => fetchAIInsight(latestPortfolioStateRef.current, { refresh: true })}
                                startIcon={<RefreshIcon />}
                                size="small"
                                loading={aiRefreshing}
                                disabled={!latestPortfolioStateRef.current || aiLoading}
                            >
                                Refresh AI
                            </LoadingButton>
                        )}
                    >
                            {demo ? (
                                <Typography sx={{ fontSize: 14, color: 'text.secondary', lineHeight: 1.55 }}>
                                    AI-assisted insights are available after sign-in for a private portfolio. This demo keeps the public view read-only and avoids generating AI output for anonymous visitors.
                                </Typography>
                            ) : (
                                <>
                            <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: -0.75, mb: 1.25 }}>AI-assisted observations based only on your portfolio data and available market context. Not financial advice.</Typography>

                            {aiLoading && !aiInsight ? (
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.75 }}>
                                    <CircularProgress size={16} />
                                    <Typography sx={{ fontSize: 14, color: 'text.secondary' }}>Preparing AI insights...</Typography>
                                </Box>
                            ) : null}

                            {aiError ? (
                                <Alert
                                    severity={aiError.rateLimited ? 'warning' : 'error'}
                                    role="alert"
                                    sx={{ mb: aiInsight ? 1 : 0, fontSize: 14, lineHeight: 1.45 }}
                                >
                                    {aiError.rateLimited ? <strong>AI insights are temporarily rate-limited. </strong> : null}
                                    {aiError.message}
                                </Alert>
                            ) : null}

                            {aiInsight?.marketOverview ? (
                                <Box sx={{ mb: 1.25, p: 1.25, borderRadius: 2, border: '1px solid', borderColor: 'divider', bgcolor: 'rgba(255,255,255,0.45)' }}>
                                    <Typography sx={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.08em', color: 'text.secondary', textTransform: 'uppercase' }}>Market pulse</Typography>
                                    <Typography sx={{ fontSize: 13.5, fontWeight: 750, mt: 0.35 }}>Latest session: {aiInsight.marketOverview.headline}</Typography>
                                    <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', mt: 0.75 }}>
                                        <Chip size="small" label={`Session sentiment: ${aiInsight.marketOverview.marketMood || 'neutral'}`} />
                                        {(aiInsight.marketOverview.indices || []).map((index) => (
                                            <Chip
                                                key={index.symbol || index.label}
                                                size="small"
                                                variant="outlined"
                                                label={`${index.label}: ${index.latest !== null && index.latest !== undefined ? Number(index.latest).toLocaleString('en-IN') : '—'}${index.changePct !== null && index.changePct !== undefined ? ` (${Number(index.changePct) > 0 ? '+' : ''}${Number(index.changePct).toFixed(2)}%)` : ''}`}
                                            />
                                        ))}
                                        {aiInsight.dataQuality?.freshness?.market ? (
                                            <Chip
                                                size="small"
                                                color={aiInsight.dataQuality.freshness.market === 'stale' ? 'warning' : 'default'}
                                                label={`Market data: ${aiInsight.marketOverview.observationStatus || aiInsight.dataQuality.freshness.market}`}
                                            />
                                        ) : null}
                                        <Chip size="small" variant="outlined" label={aiInsight.marketOverview.isLive ? 'Live data' : 'Daily data · not live'} />
                                    </Box>
                                    <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', mt: 0.7 }}>
                                        {aiInsight.marketOverview.indices?.some((index) => index.sessionDate) ? (
                                            <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>
                                                Latest available session: {aiInsight.marketOverview.indices.filter((index) => index.sessionDate).map((index) => `${index.label} ${index.sessionDate}${index.exchangeTimezone ? ` (${index.exchangeTimezone})` : ''}`).join(' · ')}
                                            </Typography>
                                        ) : aiInsight.marketOverview.marketDataAsOf ? (
                                            <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>
                                                Latest available daily observation: {new Date(aiInsight.marketOverview.marketDataAsOf).toLocaleDateString('en-IN')}
                                            </Typography>
                                        ) : null}
                                        {(aiInsight.marketOverview.lastObservedAt || aiInsight.marketOverview.marketDataAsOf) ? (
                                            <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>
                                                Last observed {new Date(aiInsight.marketOverview.lastObservedAt || aiInsight.marketOverview.marketDataAsOf).toLocaleString('en-IN')}
                                            </Typography>
                                        ) : null}
                                        {aiInsight.marketOverview.fetchedAt ? (
                                            <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>
                                                · fetched {new Date(aiInsight.marketOverview.fetchedAt).toLocaleString('en-IN')} (separate from observation)
                                            </Typography>
                                        ) : null}
                                    </Box>
                                    {aiInsight.benchmarkComparison?.message ? (
                                        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.65 }}>
                                            {aiInsight.benchmarkComparison.message}
                                        </Typography>
                                    ) : null}
                                </Box>
                            ) : null}

                            <Box sx={{ mb: 0.8 }}>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap', mb: 0.5 }}>
                                    <Typography sx={{ fontSize: 13, fontWeight: 800 }}>What matters to your portfolio</Typography>
                                    {aiInsight?.context?.ruleBasedFallback ? <Chip size="small" variant="outlined" label="Portfolio Snapshot" /> : null}
                                </Box>
                                {aiInsight?.summary ? (
                                    <Typography sx={{ fontSize: { xs: 14.5, sm: 15.5 }, color: 'text.primary', lineHeight: 1.55, fontWeight: 620, mb: 1.1, maxWidth: 920 }}>{aiInsight.summary}</Typography>
                                ) : null}
                                {aiInsight?.dataQuality?.portfolioAsOf ? (
                                    <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mb: 0.8 }}>
                                        Portfolio NAV as of {aiInsight.dataQuality.portfolioAsOf}
                                    </Typography>
                                ) : null}
                                {aiInsight?.dataQuality?.freshness?.portfolio === 'stale' ? (
                                    <Alert severity="warning" sx={{ mb: 1, py: 0.2, '& .MuiAlert-message': { fontSize: 12, lineHeight: 1.45 } }}>
                                        NAV data is older than its expected business-day update window. Latest valuation: {aiInsight.dataQuality.portfolioAsOf || 'unavailable'}.
                                    </Alert>
                                ) : null}
                            </Box>

                            {aiCards.length ? (
                                <>
                                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' }, gap: 1 }}>
                                    {(aiExpanded ? aiCards : aiCards.slice(0, 2)).map((card, idx) => {
                                        const relatedNames = Array.isArray(card.relatedSchemes) ? card.relatedSchemes.map(formatRelatedSchemeName) : [];
                                        return (
                                            <InsightCard key={`${card.type}-${idx}`} card={card} relatedNames={relatedNames} />
                                        );
                                    })}
                                </Box>
                                {aiCards.length > 2 ? (
                                    <Box sx={{ display: 'flex', justifyContent: 'center', mt: 1 }}>
                                        <Button size="small" onClick={() => setAiExpanded((value) => !value)}>
                                            {aiExpanded ? 'Show fewer insights' : `Show ${aiCards.length - 2} more insights`}
                                        </Button>
                                    </Box>
                                ) : null}
                                </>
                            ) : (!aiLoading && !aiError ? (
                                <Typography sx={{ fontSize: 13, color: 'text.secondary', mb: 0.8 }}>No high-confidence portfolio-specific insights were identified from currently available market developments.</Typography>
                            ) : null)}
                             {Array.isArray(aiInsight?.marketNews) && aiInsight.marketNews.length ? (
                                 <Box sx={{ mt: 1.25 }}>
                                     <Typography sx={{ fontSize: 13, fontWeight: 800, mb: 0.25 }}>Market News</Typography>
                                     <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mb: 0.7 }}>
                                         General financial coverage, not a portfolio recommendation. No verified fund holdings are available to establish company-level impact.
                                     </Typography>
                                     <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' }, gap: 0.75 }}>
                                         {aiInsight.marketNews.slice(0, 6).map((article) => (
                                             <Box component="a"
                                                 href={article.sourceUrl}
                                                 key={article.id}
                                                 target="_blank"
                                                 rel="noopener noreferrer"
                                                 aria-label={`${article.title} — ${article.sourceName}`}
                                                 sx={{ minWidth: 0, overflowWrap: 'anywhere', textDecoration: 'none', color: 'inherit', p: 1, borderRadius: 1.5, border: '1px solid', borderColor: 'divider', '&:hover': { borderColor: 'primary.main' } }}
                                             >
                                                 <Typography sx={{ fontSize: 12.5, fontWeight: 760, color: 'text.primary', lineHeight: 1.35 }}>{article.title}</Typography>
                                                 <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.35 }}>
                                                     {article.sourceName} · {article.publishedAt ? `published ${new Date(article.publishedAt).toLocaleString('en-IN')}` : 'Publication date unavailable'}
                                                 </Typography>
                                                 <Typography sx={{ fontSize: 10.8, color: 'text.secondary', mt: 0.25 }}>
                                                     {article.category || 'Market'} · {article.eventLabel || 'Market news'} · source confidence {article.sourceConfidence || 'not assessed'}
                                                 </Typography>
                                                 {article.relevanceLevel === 'indirect' ? (
                                                     <Typography sx={{ fontSize: 10.8, color: 'text.secondary', mt: 0.25 }}>
                                                         Indirect category context · portfolio-impact confidence {article.portfolioImpactConfidence || 'low'}
                                                     </Typography>
                                                 ) : null}
                                                 {article.eventType === 'analyst-price-target' ? (
                                                     <Typography sx={{ fontSize: 10.8, color: 'text.secondary', mt: 0.25 }}>
                                                         Analyst target is an estimate, not a realized stock return or expected portfolio return.
                                                     </Typography>
                                                 ) : null}
                                                 {Array.isArray(article.sources) && article.sources.length > 1 ? (
                                                     <Typography sx={{ fontSize: 10.8, color: 'text.secondary', mt: 0.25 }}>
                                                         Also reported by {article.sources.filter((source) => source.sourceUrl !== article.sourceUrl).map((source) => source.sourceName).join(', ')}
                                                     </Typography>
                                                 ) : null}
                                             </Box>
                                         ))}
                                     </Box>
                                 </Box>
                             ) : (
                                 !aiLoading && !aiError ? (
                                     <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 1 }}>No recent verified market news is available; portfolio-only analysis is shown.</Typography>
                                 ) : null
                             )}
                            {aiInsight?.dataQuality ? (
                                <Accordion
                                    disableGutters
                                    elevation={0}
                                    sx={{ mt: 1.1, border: '1px solid', borderColor: 'divider', borderRadius: '12px !important', '&:before': { display: 'none' } }}
                                >
                                    <AccordionSummary expandIcon={<ExpandMoreIcon />} aria-controls="data-quality-content" id="data-quality-header" sx={{ minHeight: 42, '& .MuiAccordionSummary-content': { my: 0.8 } }}>
                                        <Typography sx={{ fontSize: 12.5, fontWeight: 760 }}>Data quality details</Typography>
                                    </AccordionSummary>
                                    <AccordionDetails id="data-quality-content" sx={{ pt: 0, px: 1.5, pb: 1.5 }}>
                                        <Box sx={{ display: 'flex', gap: 0.65, flexWrap: 'wrap', mb: 0.8 }}>
                                            {aiInsight.dataQuality.freshness?.portfolio ? <Chip size="small" label={`NAV observation: ${aiInsight.dataQuality.freshnessDetails?.portfolioObservation || aiInsight.dataQuality.freshness.portfolio}`} /> : null}
                                            {aiInsight.dataQuality.portfolioAsOf ? <Chip size="small" variant="outlined" label={`Latest portfolio valuation: ${aiInsight.dataQuality.portfolioAsOf}`} /> : null}
                                            {aiInsight.dataQuality.freshnessDetails?.oldestPortfolioValuationDate ? <Chip size="small" variant="outlined" label={`Oldest fund valuation: ${aiInsight.dataQuality.freshnessDetails.oldestPortfolioValuationDate}`} /> : null}
                                            {aiInsight.dataQuality.portfolioFetchedAt ? <Chip size="small" variant="outlined" label={`NAV data received by app ${new Date(aiInsight.dataQuality.portfolioFetchedAt).toLocaleString('en-IN')}`} /> : null}
                                            {aiInsight.dataQuality.freshness?.news ? <Chip size="small" label={`News cache: ${aiInsight.dataQuality.freshness.news}`} /> : null}
                                            {aiInsight.dataQuality.newsFetchedAt ? <Chip size="small" variant="outlined" label={`News fetched ${new Date(aiInsight.dataQuality.newsFetchedAt).toLocaleString('en-IN')}`} /> : null}
                                            {aiInsight.dataQuality.generatedAt ? <Chip size="small" variant="outlined" label={`Insight generated ${new Date(aiInsight.dataQuality.generatedAt).toLocaleString('en-IN')}`} /> : null}
                                        </Box>
                                        {aiInsight.dataQuality.freshnessDetails?.marketLastObservedAt ? (
                                            <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mb: 0.45 }}>
                                                Market last observed {new Date(aiInsight.dataQuality.freshnessDetails.marketLastObservedAt).toLocaleString('en-IN')}; fetched {aiInsight.dataQuality.marketDataFetchedAt ? new Date(aiInsight.dataQuality.marketDataFetchedAt).toLocaleString('en-IN') : 'unknown'}.
                                            </Typography>
                                        ) : null}
                                        {aiInsight.dataQuality.freshnessDetails?.portfolioObservation === 'delayed' ? (
                                            <Typography sx={{ fontSize: 11.5, color: 'warning.dark', mb: 0.45 }}>NAV observations are delayed by one or more expected business-day updates. Recent fetch time does not make an older NAV current.</Typography>
                                        ) : null}
                                        {aiInsight.dataQuality.staleData || aiInsight.dataQuality.sourceFailureCount > 0 || aiInsight.dataQuality.limitations?.length ? (
                                            <Alert severity={aiInsight.dataQuality.staleData || aiInsight.dataQuality.sourceFailureCount > 0 ? 'warning' : 'info'} sx={{ py: 0.25, '& .MuiAlert-message': { fontSize: 11.5, lineHeight: 1.45 } }}>
                                                {(aiInsight.dataQuality.limitations || []).join(' ')}
                                            </Alert>
                                        ) : null}
                                        {aiInsight.dataQuality.newsProviderStatuses?.length ? (
                                            <Box sx={{ display: 'grid', gap: 0.45, mt: 0.8 }}>
                                                {aiInsight.dataQuality.newsProviderStatuses.map((source) => {
                                                    const rejectionReasons = Object.entries(source.rejectionReasons || {}).map(([reason, count]) => `${reason}: ${count}`).join(', ');
                                                    const exclusionReasons = Object.entries(source.exclusionReasons || {}).map(([reason, count]) => `${reason}: ${count}`).join(', ');
                                                    return (
                                                        <Typography key={source.id || source.sourceName} sx={{ fontSize: 11, color: 'text.secondary', overflowWrap: 'anywhere' }}>
                                                            {source.sourceName}: {source.providerReachable ? 'reachable' : 'unreachable'} / {source.fetchStatus}; {source.articlesReturned} returned, {source.normalizedArticles} normalized, {source.validatedArticles} validated, {source.freshEligibleArticles} fresh-eligible, {source.relevantArticles} relevant, {source.validButIrrelevantArticles} valid but irrelevant.
                                                            {rejectionReasons ? ` Rejected: ${rejectionReasons}.` : ''}
                                                            {exclusionReasons ? ` Excluded: ${exclusionReasons}.` : ''}
                                                            {source.lastSuccessfulFetchAt ? ` Last successful fetch: ${new Date(source.lastSuccessfulFetchAt).toLocaleString('en-IN')}.` : ''}
                                                            {source.fetchStatus === 'failed' && source.lastAttemptAt ? ` Last attempt: ${new Date(source.lastAttemptAt).toLocaleString('en-IN')}.` : ''}
                                                            {source.error ? ` Failure: ${source.error}.` : ''}
                                                        </Typography>
                                                    );
                                                })}
                                            </Box>
                                        ) : null}
                                    </AccordionDetails>
                                </Accordion>
                            ) : null}
                                </>
                            )}
                    </SectionCard>
                </Box>

                {/* Holdings are managed on the dedicated /holdings page */}

                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 2, mt: 2.35, mb: 1.1 }}>
                    <Box>
                        <Typography component="h2" sx={{ fontSize: { xs: 18, sm: 20 }, fontWeight: 760 }}>Your Funds</Typography>
                        <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.2 }}>Compact rows show value, gain/loss, movement, and allocation first.</Typography>
                    </Box>
                    <Chip label={`${sortedRows.length} funds`} size="small" sx={{ fontWeight: 680 }} />
                </Box>

                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.8 }}>
                    {visibleRows.map(r => (
                        <Suspense key={r.scheme_code} fallback={<Box sx={{ display: 'flex', justifyContent: 'center', p: 1 }}><CircularProgress size={18} /></Box>}>
                            {/* Reserve approx height to avoid Cumulative Layout Shift when content loads */}
                            <Box sx={{ minHeight: { xs: 68, sm: 72 } }}>
                                <SchemeAccordion r={r} totalValue={totals.marketValue} month1Label={month1Label} month2Label={month2Label} month3Label={month3Label} />
                            </Box>
                        </Suspense>
                    ))}

                    {sortedRows.length > visibleCount && (
                        <Box sx={{ display: 'flex', justifyContent: 'center', mt: 1 }}>
                            <Button onClick={() => setVisibleCount(c => Math.min(sortedRows.length, c + 8))} size="small">Show more</Button>
                        </Box>
                    )}
                    {visibleCount > 8 && (
                        <Box sx={{ display: 'flex', justifyContent: 'center', mt: 1 }}>
                            <Button onClick={() => setVisibleCount(8)} size="small">Show less</Button>
                        </Box>
                    )}
                </Box>

                {/* Back to top button */}
                <BackToTop onClick={scrollToTop} />
            </Box>
        </>
    );
}
