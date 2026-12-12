const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const {
  callGroqModel,
  buildPortfolioPrompt,
  buildPortfolioSystemPrompt,
  isGroqConfigured,
} = require('../services/llmService');
const { buildEnrichedPortfolioContext } = require('../services/portfolioContextService');

const insightCache = new Map();
const MAX_CACHE_ENTRIES = 50;
const MAX_SCHEMES = 50;
const MAX_STRING_LENGTH = 180;
const MAX_AMOUNT = 1_000_000_000_000;
const CARD_TYPES = new Set(['performance', 'concentration', 'risk', 'marketNews', 'action', 'watchpoint']);
const SEVERITIES = new Set(['positive', 'neutral', 'caution']);
const CONFIDENCE = new Set(['high', 'medium', 'low']);
const MAX_CARD_TEXT = 800;

function validationError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function cleanString(value, maxLength = MAX_STRING_LENGTH) {
  if (value === undefined || value === null) return null;
  return String(value).trim().slice(0, maxLength);
}

function cleanNumber(value, maxAbs = MAX_AMOUNT) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || Math.abs(parsed) > maxAbs) {
    throw validationError('Portfolio contains an invalid number.');
  }
  return parsed;
}

function cleanSchemeCode(value) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw validationError('Portfolio contains an invalid scheme code.');
  }
  return parsed;
}

function sanitizePortfolioDetails(rawDetails) {
  if (!rawDetails || typeof rawDetails !== 'object' || Array.isArray(rawDetails)) {
    throw validationError('Request body must contain portfolio details JSON.');
  }

  const portfolio = rawDetails.portfolio;
  const schemes = rawDetails.schemes;
  if (!portfolio || typeof portfolio !== 'object' || Array.isArray(portfolio)) {
    throw validationError('Portfolio summary is required.');
  }
  if (!Array.isArray(schemes) || schemes.length === 0) {
    throw validationError('At least one portfolio scheme is required.');
  }
  if (schemes.length > MAX_SCHEMES) {
    throw validationError(`Maximum ${MAX_SCHEMES} schemes are allowed.`);
  }

  return {
    portfolio: {
      currentValue: cleanNumber(portfolio.currentValue),
      investedAmount: cleanNumber(portfolio.investedAmount),
      totalProfitLoss: cleanNumber(portfolio.totalProfitLoss),
      oneDayChange: cleanNumber(portfolio.oneDayChange),
      oneDayChangePct: cleanNumber(portfolio.oneDayChangePct, 100),
      latestDate: cleanString(portfolio.latestDate, 24),
    },
    schemes: schemes.map((scheme) => {
      if (!scheme || typeof scheme !== 'object' || Array.isArray(scheme)) {
        throw validationError('Each scheme must be an object.');
      }
      return {
        scheme_code: cleanSchemeCode(scheme.scheme_code),
        scheme_name: cleanString(scheme.scheme_name) || '',
        principal: cleanNumber(scheme.principal),
        unit: cleanNumber(scheme.unit, 1_000_000_000),
        currentNav: cleanNumber(scheme.currentNav, 10_000_000),
        marketValue: cleanNumber(scheme.marketValue),
        profit: cleanNumber(scheme.profit),
        oneDayChange: cleanNumber(scheme.oneDayChange),
        oneDayChangePct: cleanNumber(scheme.oneDayChangePct, 100),
        latestDate: cleanString(scheme.latestDate, 24),
      };
    }),
  };
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function getPortfolioHash(portfolioDetails) {
  return crypto.createHash('sha256').update(stableStringify(portfolioDetails)).digest('hex').slice(0, 16);
}

function setCachedInsight(portfolioHash, insight) {
  if (insightCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = insightCache.keys().next().value;
    insightCache.delete(oldestKey);
  }
  insightCache.set(portfolioHash, insight);
}

function parseModelJson(rawText) {
  const text = typeof rawText === 'string' ? rawText.trim() : '';
  const candidates = [text];

  // Models can still wrap JSON in a Markdown fence or a short explanation,
  // even when JSON output is requested. The schema validation below remains
  // the final guardrail for the parsed object.
  const unfenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  if (unfenced && unfenced !== text) candidates.push(unfenced);

  const firstBrace = unfenced.indexOf('{');
  const lastBrace = unfenced.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(unfenced.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      return typeof parsed === 'string' ? JSON.parse(parsed) : parsed;
    } catch (e) {
      // Try the next normalized candidate.
    }
  }

  const error = new Error('AI response was not valid JSON.');
  error.status = 502;
  throw error;
}

function normalizeInsightPayload(rawPayload, submittedSchemeCodes, enrichedContext) {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    const error = new Error('AI response did not match the expected insight schema.');
    error.status = 502;
    throw error;
  }

  const summary = typeof rawPayload.summary === 'string'
    ? rawPayload.summary.trim()
    : '';
  if (summary.length > 500) {
    throw Object.assign(new Error('AI response exceeded the allowed field length.'), { status: 502 });
  }
  const cardsRaw = Array.isArray(rawPayload.cards) ? rawPayload.cards.slice(0, 5) : [];
  if (cardsRaw.length < 1 || cardsRaw.length > 5) {
    throw Object.assign(new Error('AI response did not include 1-5 cards.'), { status: 502 });
  }
  const trustedArticles = new Map(
    (enrichedContext?.marketNews?.articles || []).map((article) => [article.id, article]),
  );
  const cards = cardsRaw.map((card) => {
    if (!card || typeof card !== 'object' || Array.isArray(card)) {
      throw Object.assign(new Error('AI response did not match the expected insight schema.'), { status: 502 });
    }
    if (!CARD_TYPES.has(card.type) || !SEVERITIES.has(card.severity)) {
      throw Object.assign(new Error('AI response did not match the expected insight schema.'), { status: 502 });
    }
    if (typeof card.title !== 'string') {
      throw Object.assign(new Error('AI response did not match the expected insight schema.'), { status: 502 });
    }
    const legacyMessage = typeof card.message === 'string' ? card.message : '';
    const whatHappened = typeof card.whatHappened === 'string' ? card.whatHappened.trim() : '';
    const whyItMatters = typeof card.whyItMatters === 'string' ? card.whyItMatters.trim() : '';
    const portfolioImpact = typeof card.portfolioImpact === 'string' ? card.portfolioImpact.trim() : '';
    const recommendedReview = typeof card.recommendedReview === 'string' ? card.recommendedReview.trim() : '';
    const message = legacyMessage || [whatHappened, whyItMatters, portfolioImpact, recommendedReview]
      .filter(Boolean).join(' ');
    if (card.title.length > 120 || message.length > 1000) {
      throw Object.assign(new Error('AI response exceeded the allowed field length.'), { status: 502 });
    }
    const type = card.type;
    const severity = card.severity;
    const relatedSchemes = Array.isArray(card?.relatedSchemes)
      ? card.relatedSchemes.map(Number)
        .filter(Number.isInteger)
        .filter((code) => submittedSchemeCodes.has(code))
        .filter((code, index, codes) => codes.indexOf(code) === index)
      : [];

    const sourceIds = Array.isArray(card.sourceIds)
      ? card.sourceIds.map(String).filter((id) => trustedArticles.has(id)).slice(0, 3)
      : [];
    return {
      type,
      title: typeof card?.title === 'string' && card.title.trim()
        ? card.title.trim().slice(0, 120)
        : 'Portfolio observation',
      severity,
      message: message.slice(0, 1_000),
      whatHappened: whatHappened.slice(0, MAX_CARD_TEXT),
      whyItMatters: whyItMatters.slice(0, MAX_CARD_TEXT),
      portfolioImpact: portfolioImpact.slice(0, MAX_CARD_TEXT),
      recommendedReview: recommendedReview.slice(0, MAX_CARD_TEXT),
      relatedSchemes,
      sourceIds,
      confidence: CONFIDENCE.has(card.confidence) ? card.confidence : 'medium',
    };
  }).filter((card) => card.message);

  if (!summary || cards.length === 0) {
    const error = new Error('AI response did not include a summary and at least one card.');
    error.status = 502;
    throw error;
  }

  const trustedNews = (enrichedContext?.marketNews?.articles || []).slice(0, 10).map((article) => ({
    id: article.id,
    title: cleanString(article.title, 240) || 'Market update',
    sourceName: cleanString(article.sourceName, 100) || 'News source',
    sourceUrl: article.sourceUrl,
    publishedAt: article.publishedAt,
    relevance: cleanString(article.relevance, 300) || 'Potential market-wide relevance.',
  }));

  const rawOverview = rawPayload.marketOverview;
  const marketOverview = rawOverview && typeof rawOverview === 'object'
    ? {
        headline: cleanString(rawOverview.headline, 180) || 'Market overview unavailable',
        asOf: typeof rawOverview.asOf === 'string' ? rawOverview.asOf : enrichedContext?.marketContext?.fetchedAt || null,
        marketMood: ['positive', 'neutral', 'cautious', 'mixed'].includes(rawOverview.marketMood)
          ? rawOverview.marketMood
          : 'neutral',
      }
    : {
        headline: 'Portfolio analysis',
        asOf: enrichedContext?.marketContext?.fetchedAt || null,
        marketMood: 'neutral',
      };

  const rawQuality = rawPayload.dataQuality;
  const dataQuality = rawQuality && typeof rawQuality === 'object'
    ? {
        portfolioAsOf: typeof rawQuality.portfolioAsOf === 'string'
          ? rawQuality.portfolioAsOf
          : enrichedContext?.facts?.asOfDate || null,
        newsAsOf: typeof rawQuality.newsAsOf === 'string'
          ? rawQuality.newsAsOf
          : enrichedContext?.marketNews?.fetchedAt || null,
        staleData: rawQuality.staleData === true,
        limitations: Array.isArray(rawQuality.limitations)
          ? rawQuality.limitations.map((item) => cleanString(item, 180)).filter(Boolean).slice(0, 10)
          : [],
      }
    : {
        portfolioAsOf: enrichedContext?.facts?.asOfDate || null,
        newsAsOf: enrichedContext?.marketNews?.fetchedAt || null,
        staleData: false,
        limitations: enrichedContext?.contextNotes || [],
      };

  return { summary, cards, marketOverview, marketNews: trustedNews, dataQuality };
}

function buildPortfolioFallback(enrichedContext) {
  const facts = enrichedContext?.facts || {};
  const totals = facts.totals || {};
  const cards = [];
  const hasNumber = (value) => value !== null && value !== undefined && Number.isFinite(Number(value));
  const formatRupees = (value) => new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number(value));

  if (hasNumber(totals.currentValue) && hasNumber(totals.investedAmount) && hasNumber(totals.totalProfitLoss)) {
    const returnPct = hasNumber(totals.totalReturnPct)
      ? Number(totals.totalReturnPct)
      : Number(totals.investedAmount)
        ? (Number(totals.totalProfitLoss) / Number(totals.investedAmount)) * 100
        : null;
    const returnText = returnPct === null ? '' : ` (${returnPct.toFixed(1)}% of invested amount)`;
    cards.push({
      type: 'performance',
      title: 'Calculated portfolio position',
      severity: Number(totals.totalProfitLoss) > 0 ? 'positive' : Number(totals.totalProfitLoss) < 0 ? 'caution' : 'neutral',
      message: `Current value is ${formatRupees(totals.currentValue)} against ${formatRupees(totals.investedAmount)} invested; P/L is ${formatRupees(totals.totalProfitLoss)}${returnText}. Review the period and NAV freshness before comparing performance.`,
      relatedSchemes: [],
    });
  }

  const concentration = facts.concentration || {};
  if (hasNumber(concentration.largestAllocationPct) && concentration.largestSchemeName) {
    const allocationPct = Number(concentration.largestAllocationPct);
    cards.push({
      type: 'concentration',
      title: 'Largest holding weight',
      severity: allocationPct >= 40 ? 'caution' : 'neutral',
      message: `${String(concentration.largestSchemeName).slice(0, 120)} represents ${allocationPct.toFixed(1)}% of calculated portfolio value. Review whether this concentration matches your investment horizon and risk tolerance.`,
      relatedSchemes: hasNumber(concentration.largestSchemeCode) ? [Number(concentration.largestSchemeCode)] : [],
    });
  }

  const largestCategory = Array.isArray(facts.categoryExposure) ? facts.categoryExposure[0] : null;
  if (largestCategory && hasNumber(largestCategory.allocationPct) && largestCategory.category) {
    cards.push({
      type: 'risk',
      title: 'Approximate category exposure',
      severity: 'neutral',
      message: `${String(largestCategory.category).slice(0, 60)} is approximately ${Number(largestCategory.allocationPct).toFixed(1)}% of the portfolio, inferred from scheme names. Verify classifications and review the mix against your target allocation.`,
      relatedSchemes: [],
    });
  }

  if (!cards.length) return null;
  return {
    summary: 'AI insight cards were unavailable, so these rule-based observations use calculated portfolio values only.',
    marketOverview: {
      headline: 'Portfolio data review',
      asOf: enrichedContext?.marketContext?.fetchedAt || null,
      marketMood: 'neutral',
    },
    cards,
    dataQuality: {
      portfolioAsOf: facts.asOfDate || null,
      newsAsOf: enrichedContext?.marketNews?.fetchedAt || null,
      staleData: false,
      limitations: [
        'Rule-based fallback used because the AI response did not include cards.',
        ...(enrichedContext?.contextNotes || []),
      ].slice(0, 10),
    },
  };
}

router.post('/', async (req, res) => {
  try {
    const { portfolio, refresh } = req.body;
    const rawPortfolioDetails = portfolio || Object.fromEntries(
      Object.entries(req.body || {}).filter(([key]) => key !== 'refresh')
    );
    const portfolioDetails = sanitizePortfolioDetails(rawPortfolioDetails);

    const portfolioHash = getPortfolioHash(portfolioDetails);
    const cacheDate = new Date().toISOString().slice(0, 10);

    if (!isGroqConfigured()) {
      return res.status(503).json({
        error: 'AI portfolio insights are not configured',
        message: 'AI insights are temporarily busy. Please try again in a moment.',
      });
    }

    const enrichedContext = await buildEnrichedPortfolioContext(portfolioDetails);
    const newsCacheVersion = enrichedContext.marketNews?.fetchedAt || 'news-empty';
    const freshCacheKey = `${req.user.id}:${portfolioHash}:${cacheDate}:${newsCacheVersion}`;
    if (!refresh && insightCache.has(freshCacheKey)) {
      return res.json(insightCache.get(freshCacheKey));
    }
    const prompt = buildPortfolioPrompt(enrichedContext);
    const systemPrompt = buildPortfolioSystemPrompt();
    const insightResult = await callGroqModel({ prompt, systemPrompt });
    const submittedSchemeCodes = new Set(portfolioDetails.schemes.map((scheme) => scheme.scheme_code));
    let rawInsight = parseModelJson(insightResult.reply);
    let ruleBasedFallback = false;
    if (!Array.isArray(rawInsight?.cards) || rawInsight.cards.length === 0) {
      const fallbackInsight = buildPortfolioFallback(enrichedContext);
      if (fallbackInsight) {
        rawInsight = fallbackInsight;
        ruleBasedFallback = true;
      }
    }
    const parsedInsight = normalizeInsightPayload(
      rawInsight,
      submittedSchemeCodes,
      enrichedContext,
    );

    const responseBody = {
      summary: parsedInsight.summary,
      marketOverview: parsedInsight.marketOverview,
      cards: parsedInsight.cards,
      marketNews: parsedInsight.marketNews,
      dataQuality: parsedInsight.dataQuality,
      provider: ruleBasedFallback ? 'portfolio-rules' : insightResult.provider,
      model: ruleBasedFallback ? 'deterministic-fallback' : insightResult.model,
      portfolioHash,
      context: {
        factsIncluded: true,
        marketContextIncluded: Boolean(enrichedContext.marketContext?.included),
        marketSources: enrichedContext.marketContext?.sources || [],
        marketFetchedAt: enrichedContext.marketContext?.fetchedAt || null,
        newsIncluded: Boolean(enrichedContext.marketNews?.included),
        newsSources: (enrichedContext.marketNews?.articles || []).map((article) => article.sourceName),
        newsFetchedAt: enrichedContext.marketNews?.fetchedAt || null,
        ruleBasedFallback,
        categoryInference: true,
      },
    };
    setCachedInsight(freshCacheKey, responseBody);

    return res.json(responseBody);
  } catch (error) {
    console.error('[portfolioInsight] error', error);

    const status = error?.status && Number.isInteger(error.status) ? error.status : 500;
    const retryAfterSeconds = status === 429 && Number.isFinite(error?.retryAfterSeconds)
      ? Math.min(3600, Math.max(1, Math.ceil(error.retryAfterSeconds)))
      : null;
    if (retryAfterSeconds) {
      res.set('Retry-After', String(retryAfterSeconds));
    }
    const safeMessage = status === 429
      ? retryAfterSeconds
        ? `AI insights are temporarily rate-limited. Please try again in about ${retryAfterSeconds} seconds.`
        : 'AI insights are temporarily rate-limited. Please try again shortly.'
      : status === 400
      ? error.message
      : status === 502
        ? 'AI insights returned an unexpected response. Please try again later.'
        : status === 503
          ? 'AI insights are temporarily busy. Please try again in a moment.'
          : 'AI insights could not be generated right now.';
    return res.status(status >= 400 && status < 600 ? status : 500).json({
      error: 'Unable to generate portfolio insight.',
      message: safeMessage,
      ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
    });
  }
});

router.normalizeInsightPayload = normalizeInsightPayload;
router.buildPortfolioFallback = buildPortfolioFallback;
router.parseModelJson = parseModelJson;
module.exports = router;
