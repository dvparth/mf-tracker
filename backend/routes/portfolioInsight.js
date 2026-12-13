const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const {
  buildPortfolioPrompt,
  buildPortfolioSystemPrompt,
} = require('../services/llmService');
const { defaultAIExecutionService } = require('../services/aiExecutionService');
const { buildEnrichedPortfolioContext } = require('../services/portfolioContextService');
const {
  SOURCE_PROVIDERS,
  canonicalizeArticleUrl,
  hasQualifyingMacroEvidence,
  sanitizeUntrustedText,
} = require('../services/marketNewsService');

const insightCache = new Map();
const MAX_CACHE_ENTRIES = 50;
const MAX_SCHEMES = 50;
const MAX_STRING_LENGTH = 180;
const MAX_AMOUNT = 1_000_000_000_000;
const CARD_TYPES = new Set(['performance', 'concentration', 'risk', 'marketNews', 'macro', 'action', 'watchpoint']);
const SEVERITIES = new Set(['positive', 'neutral', 'caution']);
const MAX_CARD_TEXT = 800;
const BENCHMARK_UNAVAILABLE_MESSAGE = 'Benchmark comparison is currently unavailable.';
const TRUSTED_SOURCE_HOSTS = new Set(SOURCE_PROVIDERS.map((provider) => (
  new URL(provider.sourceUrl).hostname.replace(/^www\./, '')
)));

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

function formatRupees(value) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number(value));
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
      fetchedAt: cleanString(portfolio.fetchedAt, 40),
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
  const portfolioIdentity = {
    ...portfolioDetails,
    portfolio: { ...portfolioDetails.portfolio },
  };
  delete portfolioIdentity.portfolio.fetchedAt;
  return crypto.createHash('sha256').update(stableStringify(portfolioIdentity)).digest('hex').slice(0, 16);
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

function getTrustedSourceUrl(value) {
  try {
    const canonicalUrl = canonicalizeArticleUrl(value);
    if (!canonicalUrl) return null;
    const url = new URL(canonicalUrl);
    if (url.protocol !== 'https:' || !TRUSTED_SOURCE_HOSTS.has(url.hostname.replace(/^www\./, ''))) return null;
    return canonicalUrl;
  } catch {
    return null;
  }
}

function sanitizeApiPayload(value, key = null) {
  if (key === 'sourceUrl') return getTrustedSourceUrl(value);
  if (typeof value === 'string') return sanitizeUntrustedText(value, 10_000);
  if (Array.isArray(value)) return value.map((item) => sanitizeApiPayload(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([childKey, childValue]) => [
      childKey,
      sanitizeApiPayload(childValue, childKey),
    ]));
  }
  return value;
}

function getMacroTheme(article) {
  const topics = article?.relevantTopics || [];
  const text = `${article?.title || ''} ${article?.summary || ''}`;
  if (topics.includes('SEBI and fund regulation')) {
    return {
      key: 'regulation-policy',
      label: 'Regulation and policy',
      summary: 'A regulatory update concerns financial-sector rules or regulatory action.',
      whyItMatters: 'Regulatory changes can affect market rules and mutual-fund operations.',
      potentialRelevance: 'Financial-sector policy may be relevant to mutual-fund operations and market conditions.',
      recommendedReview: 'Review official regulator communications for changes that apply to mutual-fund schemes.',
    };
  }
  if (['RBI monetary policy', 'Interest rates', 'Liquidity conditions', 'Debt markets']
    .some((topic) => topics.includes(topic))) {
    return {
      key: 'rates-liquidity-debt',
      label: 'Rates, liquidity and debt markets',
      summary: 'A monetary-policy development concerns interest rates, liquidity or debt-market conditions.',
      whyItMatters: 'Policy rates and liquidity can influence debt-market conditions.',
      potentialRelevance: 'Rate and liquidity changes can affect debt-oriented funds and other rate-sensitive asset classes.',
      recommendedReview: 'Review debt-category allocation sensitivity to changes in RBI policy rates.',
    };
  }
  if (topics.includes('Inflation')) {
    return {
      key: 'inflation',
      label: 'Inflation and rate expectations',
      summary: 'Inflation data can shape expectations for interest rates and economic conditions.',
      whyItMatters: 'Inflation trends can influence interest-rate expectations and costs across the economy.',
      potentialRelevance: 'Inflation may affect broad market and policy conditions.',
      recommendedReview: 'Review subsequent inflation releases and debt-fund sensitivity before changing allocation assumptions.',
    };
  }
  if (['Mutual fund flows', 'FII/FPI flows', 'DII flows'].some((topic) => topics.includes(topic))) {
    return {
      key: 'fund-flows',
      label: 'Fund-flow trends',
      summary: 'Market data points to aggregate mutual-fund or institutional flow trends.',
      whyItMatters: 'Aggregate flows can influence broad market liquidity.',
      potentialRelevance: 'Fund-flow trends may affect market conditions relevant to investors generally.',
      recommendedReview: 'Review category allocation alongside subsequent verified flow and liquidity updates.',
    };
  }
  if (topics.includes('Equity markets')
    && /\b(?:market structure|trading structure|settlement cycle|market-wide circuit|trading mechanism)\b/i.test(text)) {
    return {
      key: 'market-structure',
      label: 'Market structure development',
      summary: 'A market-wide structural or trading-mechanism change has been reported.',
      whyItMatters: 'Structural changes can alter market access, settlement or trading conditions.',
      potentialRelevance: 'This may affect broad market operations but does not establish a portfolio-specific effect.',
      recommendedReview: 'Review whether the reported market-structure change affects the trading or settlement of held fund units.',
    };
  }
  if (/\b(inflation|CPI|consumer price)\b/i.test(text)) {
    return null;
  }
  return null;
}

function buildMacroObservationCard(articles, theme) {
  const supportingArticles = [...articles]
    .filter((article) => getTrustedSourceUrl(article?.sourceUrl) && hasQualifyingMacroEvidence(article))
    .sort((left, right) => (
      Number(right.rankingScore || 0) - Number(left.rankingScore || 0)
      || new Date(right.publishedAt) - new Date(left.publishedAt)
    ))
    .slice(0, 3);
  if (!supportingArticles.length || !theme) return null;
  const strongestArticle = supportingArticles[0];
  const sourceConfidence = supportingArticles.some((article) => article.sourceConfidence === 'high')
    ? 'high'
    : strongestArticle.sourceConfidence || 'medium';
  const evidence = supportingArticles.map((article) => ({
    id: article.id,
    title: sanitizeUntrustedText(article.title, 240) || 'Market development',
    sourceName: sanitizeUntrustedText(article.sourceName, 100) || 'News source',
    sourceUrl: getTrustedSourceUrl(article.sourceUrl),
    publishedAt: article.publishedAt || null,
    topic: theme.label,
    sourceConfidence: ['high', 'medium', 'low'].includes(article.sourceConfidence)
      ? article.sourceConfidence
      : 'not-assessed',
    sources: (Array.isArray(article.sources) ? article.sources : [])
      .slice(0, 3)
      .map((source) => ({
        sourceName: sanitizeUntrustedText(source.sourceName, 100) || 'News source',
        sourceUrl: getTrustedSourceUrl(source.sourceUrl),
        publishedAt: source.publishedAt || null,
      }))
      .filter((source) => source.sourceUrl),
  }));
  const whatHappened = theme.summary;
  const limitation = 'Verified holdings and category-level exposures are unavailable, so portfolio-specific impact cannot currently be confirmed. This is general context, not a return forecast.';
  const message = [
    whatHappened,
    theme.whyItMatters,
    `Potential relevance: ${theme.potentialRelevance}`,
    theme.recommendedReview,
  ].join(' ');
  return {
    type: 'macro',
    theme: theme.key,
    title: theme.label,
    severity: 'neutral',
    message,
    whatHappened,
    whyItMatters: theme.whyItMatters,
    portfolioImpact: theme.potentialRelevance,
    recommendedReview: theme.recommendedReview,
    relatedSchemes: [],
    sourceIds: evidence.map((item) => item.id),
    evidence,
    evidenceSummary: theme.summary,
    limitations: [limitation],
    relevanceLevel: 'general',
    relevanceReason: 'General macro context; no direct portfolio exposure is asserted.',
    sourceConfidence,
    sourceConfidenceReason: 'The source is an established publisher or regulator; article claims have not been independently fact-checked.',
    portfolioImpactConfidence: 'low',
    portfolioImpactConfidenceReason: 'This is a qualitative assessment of a broad market signal.',
  };
}

function buildMacroObservationCards(enrichedContext, limit = 3) {
  if (!Number.isInteger(limit) || limit <= 0) return [];
  const currentValue = Number(enrichedContext?.facts?.totals?.currentValue);
  if (!Number.isFinite(currentValue) || currentValue <= 0) return [];
  const themes = new Map();
  const articles = [...(enrichedContext?.marketNews?.articles || [])]
    .filter(hasQualifyingMacroEvidence)
    .sort((left, right) => (
      Number(right.rankingScore || 0) - Number(left.rankingScore || 0)
      || new Date(right.publishedAt) - new Date(left.publishedAt)
    ));
  for (const article of articles) {
    const theme = getMacroTheme(article);
    if (!theme) continue;
    if (!themes.has(theme.key)) themes.set(theme.key, { theme, articles: [] });
    themes.get(theme.key).articles.push(article);
  }
  return [...themes.values()]
    .map(({ theme, articles: themeArticles }) => buildMacroObservationCard(themeArticles, theme))
    .filter(Boolean)
    .slice(0, limit);
}

function deriveMarketMood(indices) {
  const changes = (indices || [])
    .map((item) => item.changePct)
    .filter((value) => value !== null && value !== undefined && value !== '')
    .map(Number)
    .filter(Number.isFinite);
  if (changes.length < 2) return 'neutral';
  const sessions = (indices || []).filter((item) => item?.changePct !== null
    && item?.changePct !== undefined
    && item?.changePct !== '')
    .map((item) => item.sessionDate);
  if (sessions.length > 1 && (!sessions.every(Boolean) || new Set(sessions).size > 1)) return 'not-comparable';
  const directions = changes.map((change) => (change > 0.1 ? 1 : change < -0.1 ? -1 : 0));
  if (directions.every((direction) => direction === 1)) return 'positive';
  if (directions.every((direction) => direction === -1)) return 'cautious';
  if (directions.every((direction) => direction === 0)) return 'neutral';
  return 'mixed';
}

function buildMarketHeadline(indices) {
  const available = (indices || []).filter((item) => (
    item.changePct !== null
    && item.changePct !== undefined
    && item.changePct !== ''
    && Number.isFinite(Number(item.changePct))
  ));
  if (!available.length) return 'Latest market index data is unavailable.';
  if (available.length === 1) {
    const index = available[0];
    return `${index.label} ${Number(index.changePct) >= 0 ? 'rose' : 'fell'} ${Math.abs(Number(index.changePct)).toFixed(2)}% on its latest available session.`;
  }
  const sessions = available.map((index) => index.sessionDate);
  if (!sessions.every(Boolean) || new Set(sessions).size > 1) {
    return 'Index observations are not from the same verified session; daily changes are shown separately.';
  }
  if (available.every((index) => Number(index.changePct) > 0.1)) {
    return 'Nifty 50 and Sensex both rose on their latest available session.';
  }
  if (available.every((index) => Number(index.changePct) < -0.1)) {
    return 'Nifty 50 and Sensex both fell on their latest available session.';
  }
  if (available.every((index) => Math.abs(Number(index.changePct)) <= 0.1)) {
    return 'Nifty 50 and Sensex were broadly unchanged on their latest available session.';
  }
  return 'Nifty 50 and Sensex moved in different directions on their latest available session.';
}

function normalizedCardWords(card) {
  return new Set(`${card.title} ${card.message}`.toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 3));
}

function cardsAreDuplicates(left, right) {
  if (left.type !== right.type) return false;
  const leftTitle = left.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const rightTitle = right.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (leftTitle && leftTitle === rightTitle) return true;
  const leftWords = normalizedCardWords(left);
  const rightWords = normalizedCardWords(right);
  if (leftWords.size < 5 || rightWords.size < 5) return false;
  const overlap = [...leftWords].filter((word) => rightWords.has(word)).length;
  return overlap / new Set([...leftWords, ...rightWords]).size >= 0.82;
}

function containsUnsupportedBenchmarkClaim(value) {
  const text = String(value || '');
  return /\b(portfolio|funds?|investments?)\b/i.test(text)
    && /\b(nifty|sensex|benchmark|index|indices)\b/i.test(text);
}

function cardText(card) {
  return [
    card?.title,
    card?.message,
    card?.whatHappened,
    card?.whyItMatters,
    card?.portfolioImpact,
    card?.recommendedReview,
  ].filter((value) => typeof value === 'string').join(' ');
}

function containsUnsupportedStockExposureClaim(value) {
  const text = String(value || '');
  return text.split(/[.!?;]+/).some((sentence) => (
    /\b(portfolio|fund|scheme|mutual fund)\b/i.test(sentence)
    && /\b(owns?|holds?|holding|holdings|exposure(?:\s+to|\s+in)?|invested in|benefits?(?:\s+from)?|impact(?:s|ed)?|affects?|affected by)\b/i.test(sentence)
    && !/\b(no|not|never|cannot|without|unverified|unavailable|unknown|unclear|does not|doesn't|not established)\b/i.test(sentence)
  ));
}

function containsUnsupportedTargetReturnClaim(value) {
  return String(value || '').split(/[.!?;]+/).some((sentence) => (
    /\b(analyst target|price target|implied upside|upside)\b/i.test(sentence)
    && /\b(portfolio|fund|investment|return|opportunity|will gain|guaranteed|expected)\b/i.test(sentence)
    && !/\b(?:not|never|no|cannot|isn't|is not)\b.{0,40}\b(?:realized|realised|expected|portfolio return|a return|opportunity|will gain)\b/i.test(sentence)
  ));
}

function containsUnsupportedConcentrationClaim(value) {
  return /\b(concentrat(?:ed|ion)|diversif(?:ied|ication))\b/i.test(String(value || ''));
}

function containsUnsupportedPeriodReturnClaim(value) {
  const text = String(value || '');
  return /\b(portfolio|funds?|investments?)\b/i.test(text)
    && /\b(return|performance|gained|lost|profit)\b/i.test(text)
    && /\b(ytd|mtd|qtd|year[- ]to[- ]date|month[- ]to[- ]date|(?:1|one)[- ]?(?:month|year)|(?:1m|1y)|monthly|quarterly|annual(?:ly|ized)?|last\s+(?:month|year|\d+\s+(?:days?|weeks?|months?|years?))|past\s+(?:month|year|\d+\s+(?:days?|weeks?|months?|years?))|previous\s+(?:month|year))\b/i.test(text);
}

function filterUnsupportedFinancialCards(rawInsight, enrichedContext) {
  // Root cause: the earlier prompt excluded news and this filter discarded every news card,
  // so validated macro developments could never become portfolio observations. The macro path
  // now requires a trusted citation, portfolio context, and conditional exposure language.
  const citedInsight = filterUncitedMarketCards(rawInsight, enrichedContext);
  if (!Array.isArray(citedInsight?.cards)) return citedInsight;
  const facts = enrichedContext?.facts || {};
  const concentrationPct = Number(facts.concentration?.largestAllocationPct);
  const hasHighFundAllocation = Number.isFinite(concentrationPct) && concentrationPct >= 45;
  const hasDailyDecline = Number(facts.totals?.oneDayChange) < 0;
  const hasPortfolioPositionData = [
    facts.totals?.currentValue,
    facts.totals?.investedAmount,
    facts.totals?.totalProfitLoss,
  ].every((value) => value !== null && value !== undefined && Number.isFinite(Number(value)));
  const hasHistoricalRiskData = enrichedContext?.dataAvailability?.historicalVolatility === true
    || enrichedContext?.dataAvailability?.drawdown === true;
  const macroArticleIds = new Set((enrichedContext?.marketNews?.articles || [])
    .filter((article) => hasQualifyingMacroEvidence(article) && getTrustedSourceUrl(article.sourceUrl))
    .map((article) => String(article.id)));
  return {
    ...citedInsight,
    cards: citedInsight.cards.filter((card) => {
      const text = cardText(card);
      if (card?.type === 'marketNews') return false;
      if (card?.type === 'macro') {
        const hasPortfolioContext = Number.isFinite(Number(facts.totals?.currentValue))
          && Number(facts.totals.currentValue) > 0;
        const citedMacroArticle = (Array.isArray(card.sourceIds) ? card.sourceIds : [])
          .some((id) => macroArticleIds.has(String(id)));
        if (!hasPortfolioContext || !citedMacroArticle) return false;
        if (containsUnsupportedBenchmarkClaim(text)
          || containsUnsupportedStockExposureClaim(text)
          || containsUnsupportedTargetReturnClaim(text)
          || containsUnsupportedPeriodReturnClaim(text)
          || /\b(buy|sell|switch|redeem|invest in|guaranteed return)\b/i.test(text)) return false;
        return true;
      }
      if (!['performance', 'concentration'].includes(card?.type)) return false;
      if (card?.type !== 'marketNews') {
        if (containsUnsupportedBenchmarkClaim(text) || containsUnsupportedStockExposureClaim(text)) return false;
        if (card?.type !== 'concentration' && containsUnsupportedConcentrationClaim(text)) return false;
        if (containsUnsupportedTargetReturnClaim(text) || containsUnsupportedPeriodReturnClaim(text)) return false;
        if (/\b(historical volatility|volatility|drawdown)\b/i.test(text) && !hasHistoricalRiskData) return false;
      }
      if (card?.type === 'risk' && !hasHistoricalRiskData) return false;
      if (card?.type === 'performance' && !hasPortfolioPositionData) return false;
      if (hasDailyDecline
        && card?.type !== 'marketNews'
        && card?.severity === 'caution'
        && /\b(one[- ]day|daily|today)\b/i.test(text)) return false;
      if (card?.type === 'concentration' && !hasHighFundAllocation) return false;
      if (Array.isArray(card?.sourceIds) && card.sourceIds.length) return false;
      return true;
    }),
  };
}

function filterUncitedMarketCards(rawInsight, enrichedContext) {
  if (!Array.isArray(rawInsight?.cards)) return rawInsight;
  const trustedIds = new Set((enrichedContext?.marketNews?.articles || [])
    .filter((article) => getTrustedSourceUrl(article.sourceUrl))
    .map((article) => article.id));
  return {
    ...rawInsight,
    cards: rawInsight.cards.filter((card) => (
      card?.type !== 'marketNews'
      || (Array.isArray(card.sourceIds) && card.sourceIds.some((id) => trustedIds.has(String(id))))
    )),
  };
}

function hasUsableInsightContent(rawInsight) {
  if (!rawInsight || typeof rawInsight !== 'object' || Array.isArray(rawInsight)) return false;
  const hasSummary = typeof rawInsight.summary === 'string' && rawInsight.summary.trim().length > 0;
  const hasCardText = Array.isArray(rawInsight.cards) && rawInsight.cards.some((card) => (
    card
    && typeof card === 'object'
    && !Array.isArray(card)
    && [card.message, card.whatHappened, card.whyItMatters, card.portfolioImpact, card.recommendedReview]
      .some((value) => typeof value === 'string' && value.trim().length > 0)
  ));
  return hasSummary && hasCardText;
}

function normalizeInsightPayload(rawPayload, submittedSchemeCodes, enrichedContext) {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    const error = new Error('AI response did not match the expected insight schema.');
    error.status = 502;
    throw error;
  }

  const filteredPayload = filterUnsupportedFinancialCards(rawPayload, enrichedContext);
  const modelSummary = typeof filteredPayload.summary === 'string'
    ? filteredPayload.summary.trim()
    : '';
  if (modelSummary.length > 500) {
    throw Object.assign(new Error('AI response exceeded the allowed field length.'), { status: 502 });
  }
  const summary = buildVerifiedPortfolioSummary(enrichedContext?.facts);
  const cardsRaw = Array.isArray(filteredPayload.cards) ? filteredPayload.cards.slice(0, 3) : [];
  if (cardsRaw.length > 5) {
    throw Object.assign(new Error('AI response exceeded the five-card limit.'), { status: 502 });
  }
  const trustedArticles = new Map(
    (enrichedContext?.marketNews?.articles || []).map((article) => [article.id, article]),
  );
  const seenReviewActions = new Set();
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
    if (!['performance', 'concentration', 'macro'].includes(type)) return null;
    const severity = card.severity;
    const relatedSchemeCandidates = Array.isArray(card?.relatedSchemes)
      ? card.relatedSchemes.map(Number)
        .filter(Number.isInteger)
        .filter((code) => submittedSchemeCodes.has(code))
        .filter((code, index, codes) => codes.indexOf(code) === index)
      : [];

    let relatedSchemes = [];
    if (type === 'concentration') {
      const concentration = enrichedContext?.facts?.concentration || {};
      if (Number(concentration.largestAllocationPct) >= 45
        && submittedSchemeCodes.has(Number(concentration.largestSchemeCode))) {
        relatedSchemes = [Number(concentration.largestSchemeCode)];
      }
    } else if (type === 'performance') {
      const computedSchemeCodes = new Set([
        ...(enrichedContext?.facts?.topPerformers || []),
        ...(enrichedContext?.facts?.weakestPerformers || []),
      ].map((scheme) => Number(scheme.scheme_code)));
      relatedSchemes = relatedSchemeCandidates.filter((code) => computedSchemeCodes.has(code));
    }

    const sourceIds = ['marketNews', 'macro'].includes(type) && Array.isArray(card.sourceIds)
      ? card.sourceIds.map(String)
        .filter((id, index, ids) => ids.indexOf(id) === index)
        .filter((id) => (
          trustedArticles.has(id)
          && getTrustedSourceUrl(trustedArticles.get(id).sourceUrl)
          && (type !== 'macro' || hasQualifyingMacroEvidence(trustedArticles.get(id)))
        ))
        .slice(0, 1)
      : [];
    const evidence = sourceIds.map((id) => {
      const article = trustedArticles.get(id);
      return {
        id: article.id,
        title: sanitizeUntrustedText(article.title, 240) || 'Market update',
        sourceName: sanitizeUntrustedText(article.sourceName, 100) || 'News source',
        sourceUrl: getTrustedSourceUrl(article.sourceUrl),
        publishedAt: article.publishedAt || null,
        eventType: cleanString(article.eventType, 60) || 'general-news',
        eventLabel: sanitizeUntrustedText(article.eventLabel, 80) || 'Market news',
        sourceConfidence: ['high', 'medium', 'low'].includes(article.sourceConfidence)
          ? article.sourceConfidence
          : 'medium',
        sourceConfidenceReason: cleanString(article.sourceConfidenceReason, 240)
          || 'The publisher is established; article claims have not been independently fact-checked.',
        articleFreshness: ['fresh', 'recent', 'older'].includes(article.articleFreshness)
          ? article.articleFreshness
          : 'unknown',
        relevanceLevel: ['direct', 'indirect', 'general'].includes(article.relevanceLevel)
          ? article.relevanceLevel
          : 'general',
        sources: (Array.isArray(article.sources) ? article.sources : [])
          .slice(0, 4)
          .map((source) => ({
            sourceName: sanitizeUntrustedText(source.sourceName, 100) || 'News source',
            sourceUrl: getTrustedSourceUrl(source.sourceUrl),
            publishedAt: source.publishedAt || null,
          }))
          .filter((source) => source.sourceUrl),
      };
    }).filter((item) => item.sourceUrl);
    const article = sourceIds.length ? trustedArticles.get(sourceIds[0]) : null;
    if (type === 'macro') {
      const requestedTheme = getMacroTheme(article)?.key;
      return buildMacroObservationCards(enrichedContext, 3)
        .find((macroCard) => macroCard.theme === requestedTheme) || null;
    }
    const relevanceLevel = type === 'marketNews'
      ? 'general'
      : ['performance', 'concentration'].includes(type) ? 'direct' : 'general';
    const relevanceReason = type === 'marketNews'
      ? 'General market context; no verified company-to-fund holdings link is available.'
      : ['performance', 'concentration'].includes(type)
        ? 'A portfolio calculation from submitted scheme values; this is not company-level stock exposure.'
        : 'No verified holding or exposure link to this portfolio is available.';
    let normalizedTitle = card.title.trim().slice(0, 120) || 'Portfolio observation';
    let normalizedMessage = message.slice(0, 1_000);
    let normalizedWhatHappened = whatHappened.slice(0, MAX_CARD_TEXT);
    let normalizedWhyItMatters = whyItMatters.slice(0, MAX_CARD_TEXT);
    let normalizedPortfolioImpact = portfolioImpact.slice(0, MAX_CARD_TEXT);
    let normalizedRecommendedReview = recommendedReview.slice(0, MAX_CARD_TEXT);
    let normalizedSeverity = severity;

    if (type === 'marketNews' && article) {
      const sourceName = sanitizeUntrustedText(article.sourceName, 100) || 'A publisher';
      const eventLabel = sanitizeUntrustedText(article.eventLabel, 80) || 'Market news';
      normalizedSeverity = 'neutral';
      const articleTitle = sanitizeUntrustedText(article.title, 120) || 'Market news';
      normalizedTitle = containsUnsupportedBenchmarkClaim(article.title)
        || containsUnsupportedStockExposureClaim(article.title)
        ? `${sourceName}: ${eventLabel}`
        : articleTitle;
      if (article.eventType === 'analyst-price-target') {
        normalizedWhatHappened = `${sourceName} reports an analyst price target.`;
        normalizedWhyItMatters = 'A price target is an estimate, not a realized stock return or guaranteed outcome.';
        normalizedPortfolioImpact = 'No verified fund holdings are available to determine whether the company is held by your funds.';
        normalizedRecommendedReview = 'Treat the target as an analyst estimate, not an expected mutual-fund return.';
      } else {
        normalizedWhatHappened = `${eventLabel}: ${normalizedTitle}`;
        normalizedWhyItMatters = article.eventType === 'forecast'
          ? 'A forecast is an estimate, not realized performance or a guaranteed outcome.'
          : article.eventType === 'company-guidance'
            ? 'Company guidance is management-provided forward-looking information, not realized performance.'
            : ['realized-return', 'historical-performance'].includes(article.eventType)
              ? 'This is a publisher-reported historical figure, not a forecast or expected portfolio return.'
              : 'This is general market news; no verified company-level fund holdings link it to your portfolio.';
        normalizedPortfolioImpact = 'Portfolio-specific impact cannot be established from the available holdings data.';
        normalizedRecommendedReview = ['forecast', 'company-guidance'].includes(article.eventType)
          ? 'Review the source assumptions; do not treat them as an expected mutual-fund return.'
          : 'Review the linked publisher report without inferring fund ownership or returns.';
      }
      normalizedMessage = [
        normalizedWhatHappened,
        normalizedWhyItMatters,
        normalizedPortfolioImpact,
        normalizedRecommendedReview,
      ].join(' ');
      relatedSchemes = [];
    } else if (type === 'performance') {
      const totals = enrichedContext?.facts?.totals || {};
      normalizedTitle = 'Portfolio value snapshot';
      normalizedSeverity = 'neutral';
      normalizedWhatHappened = `Current value is ${formatRupees(totals.currentValue)} against ${formatRupees(totals.investedAmount)} recorded principal; the calculated difference is ${formatRupees(totals.totalProfitLoss)}.`;
      normalizedWhyItMatters = 'This is an unannualized value-versus-principal snapshot; the holding period is unknown.';
      normalizedPortfolioImpact = 'A period-based return comparison is not available from this snapshot.';
      normalizedRecommendedReview = 'Use valuation history and a defined period before comparing performance.';
      normalizedMessage = [
        normalizedWhatHappened,
        normalizedWhyItMatters,
        normalizedPortfolioImpact,
        normalizedRecommendedReview,
      ].join(' ');
      relatedSchemes = [];
    } else if (type === 'concentration') {
      const concentration = enrichedContext?.facts?.concentration || {};
      const pct = Number(concentration.largestAllocationPct);
      normalizedTitle = 'Largest mutual fund allocation';
      normalizedSeverity = 'caution';
      normalizedWhatHappened = `${cleanString(concentration.largestSchemeName, 120) || 'One fund'} represents ${pct.toFixed(1)}% of current portfolio value.`;
      normalizedWhyItMatters = 'The documented high-allocation threshold is 45% for a single mutual fund.';
      normalizedPortfolioImpact = 'This measures fund allocation only; it does not establish underlying stock, sector, or overlap concentration.';
      normalizedRecommendedReview = 'Review the single-fund allocation against your own target allocation.';
      normalizedMessage = [
        normalizedWhatHappened,
        normalizedWhyItMatters,
        normalizedPortfolioImpact,
        normalizedRecommendedReview,
      ].join(' ');
    }
    if (normalizedRecommendedReview) {
      const actionKey = normalizedRecommendedReview.toLowerCase().replace(/\s+/g, ' ').trim();
      if (seenReviewActions.has(actionKey)) return null;
      seenReviewActions.add(actionKey);
    }

    const sourceConfidence = evidence.length
      ? (article?.sourceConfidence || 'medium')
      : 'not-applicable';
    const sourceConfidenceReason = evidence.length
      ? (article?.sourceConfidenceReason
        || 'The source is an established publisher or regulator; article claims have not been independently fact-checked.')
      : 'No news source is used for this portfolio calculation.';
    const portfolioImpactConfidence = evidence.length
      ? 'low'
      : ['performance', 'concentration'].includes(type) ? 'high' : 'low';
    const portfolioImpactConfidenceReason = evidence.length
      ? 'This is a broad market observation, not a measured portfolio response.'
      : ['performance', 'concentration'].includes(type)
        ? 'Calculated from the submitted portfolio values; no underlying stock exposure is inferred.'
        : 'A portfolio-specific effect is not established by the available data.';
    return {
      type,
      title: normalizedTitle,
      severity: normalizedSeverity,
      message: normalizedMessage,
      whatHappened: normalizedWhatHappened,
      whyItMatters: normalizedWhyItMatters,
      portfolioImpact: normalizedPortfolioImpact,
      recommendedReview: normalizedRecommendedReview,
      relatedSchemes,
      sourceIds,
      evidence,
      relevanceLevel,
      relevanceReason,
      sourceConfidence,
      sourceConfidenceReason,
      portfolioImpactConfidence,
      portfolioImpactConfidenceReason,
      evidenceSummary: evidence.length
        ? `The cited article describes ${evidence[0].eventLabel.toLowerCase()}.`
        : 'This observation uses portfolio value and recorded principal; it does not infer underlying security exposure.',
      limitations: evidence.length
        ? ['The cited report is not independently fact-checked.', 'No verified company-level holdings establish direct portfolio exposure.']
        : ['No historical valuation series or underlying stock/sector holdings are available.'],
    };
  }).filter((card) => card && card.message)
    .filter((card, index, allCards) => !allCards.slice(0, index).some((previous) => cardsAreDuplicates(previous, card)));
  if (!summary) {
    const error = new Error('AI response did not include a summary.');
    error.status = 502;
    throw error;
  }

  const trustedNews = (enrichedContext?.marketNews?.articles || []).slice(0, 10)
    .map((article) => {
      const sourceUrl = getTrustedSourceUrl(article.sourceUrl);
      if (!sourceUrl) return null;
      return {
        id: article.id,
        title: sanitizeUntrustedText(article.title, 240) || 'Market update',
        sourceName: sanitizeUntrustedText(article.sourceName, 100) || 'News source',
        sourceUrl,
        publishedAt: article.publishedAt || null,
        fetchedAt: article.fetchedAt || enrichedContext?.marketNews?.fetchedAt || null,
        eventType: cleanString(article.eventType, 60) || 'general-news',
        eventLabel: sanitizeUntrustedText(article.eventLabel, 80) || 'Market news',
        category: cleanString(article.category, 40) || 'market',
        selectionReason: cleanString(article.selectionReason, 240) || 'Selected from validated recent market coverage.',
        sourceConfidence: ['high', 'medium', 'low'].includes(article.sourceConfidence)
          ? article.sourceConfidence
          : 'medium',
        sourceConfidenceReason: cleanString(article.sourceConfidenceReason, 240)
          || 'The source is an established publisher or regulator; article claims have not been independently fact-checked.',
        portfolioImpactConfidence: ['high', 'medium', 'low'].includes(article.portfolioImpactConfidence)
          ? article.portfolioImpactConfidence
          : 'low',
        portfolioImpactConfidenceReason: cleanString(article.portfolioImpactConfidenceReason, 240)
          || 'This is a broad market observation, not a measured portfolio response.',
        articleFreshness: cleanString(article.articleFreshness, 20) || 'unknown',
        relevanceLevel: ['direct', 'indirect', 'general'].includes(article.relevanceLevel)
          ? article.relevanceLevel
          : 'general',
        relevance: cleanString(article.relevanceReason || article.relevance, 300)
          || 'General market context; no verified holding or exposure link is available.',
        sources: (Array.isArray(article.sources) ? article.sources : [])
          .slice(0, 4)
          .map((source) => ({
            sourceName: sanitizeUntrustedText(source.sourceName, 100) || 'News source',
            sourceUrl: getTrustedSourceUrl(source.sourceUrl),
            publishedAt: source.publishedAt || null,
          }))
          .filter((source) => source.sourceUrl),
      };
    })
    .filter(Boolean);

  const context = enrichedContext || {};
  const finiteNumberOrNull = (value) => (
    value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))
      ? Number(value)
      : null
  );
  const indices = (context.marketContext?.indices || []).slice(0, 2).map((index) => ({
    label: cleanString(index.label, 40) || 'Market index',
    latest: finiteNumberOrNull(index.latest),
    change: finiteNumberOrNull(index.change),
    changePct: finiteNumberOrNull(index.changePct),
    asOf: typeof index.asOf === 'string' ? index.asOf : null,
    sessionDate: cleanString(index.sessionDate, 20),
    exchangeTimezone: cleanString(index.exchangeTimezone, 80),
    observationInterval: cleanString(index.observationInterval, 10) || '1d',
    dataMode: cleanString(index.dataMode, 40) || 'latest-available-daily',
    isLive: index.isLive === true,
    source: cleanString(index.source, 80) || 'Market data provider',
  }));
  const marketDataAsOf = context.marketContext?.marketDataAsOf
    || (indices.map((index) => index.asOf).filter(Boolean).sort()[0] || null);
  const marketLastObservedAt = indices.map((index) => index.asOf)
    .filter(Boolean)
    .sort()
    .slice(-1)[0] || marketDataAsOf;
  const generatedAt = new Date().toISOString();
  const freshness = context.freshness || {};
  const failedSources = [
    ...(context.marketContext?.providerStatuses || [])
      .filter((provider) => provider.status === 'unavailable')
      .map((provider) => provider.label || provider.symbol || 'Market data source'),
    ...(context.marketNews?.providerStatuses || [])
      .filter((provider) => provider.fetchStatus === 'failed' || provider.status === 'fetch-failed' || provider.status === 'unavailable')
      .map((provider) => provider.sourceName || provider.id || 'News source'),
  ];
  const noArticleSources = (context.marketNews?.providerStatuses || [])
    .filter((provider) => ['no-articles', 'no-valid-articles', 'no-current-articles', 'no-relevant-articles'].includes(provider.status))
    .map((provider) => provider.sourceName || provider.id || 'News source');
  const dataQuality = {
    generatedAt,
    portfolioAsOf: context.facts?.asOfDate || null,
    portfolioFetchedAt: context.portfolio?.portfolio?.fetchedAt || null,
    marketDataAsOf,
    marketDataFetchedAt: context.marketContext?.fetchedAt || null,
    marketDataLastAttemptAt: context.marketContext?.lastAttemptAt || null,
    newsFetchedAt: context.marketNews?.fetchedAt || null,
    newsLastAttemptAt: context.marketNews?.lastAttemptAt || null,
    freshness: {
      portfolio: freshness.portfolio?.status || 'unavailable',
      market: freshness.market?.status || 'unavailable',
      news: freshness.news?.status || 'unavailable',
    },
    marketObservationStatus: freshness.market?.observationStatus || 'unavailable',
    freshnessDetails: {
      portfolioObservation: cleanString(freshness.portfolio?.observationStatus, 30) || 'unavailable',
      portfolioFetchedAt: context.portfolio?.portfolio?.fetchedAt || null,
      oldestPortfolioValuationDate: context.facts?.oldestValuationDate || context.facts?.asOfDate || null,
      marketObservation: cleanString(freshness.market?.observationStatus, 30) || 'unavailable',
      marketSessionDate: cleanString(freshness.market?.sessionDate, 20),
      marketExpectedSessionDate: cleanString(freshness.market?.expectedSessionDate, 20),
      marketLastObservedAt,
    },
    staleData: context.marketContext?.stale === true
      || context.marketNews?.stale === true
      || ['portfolio', 'market', 'news'].some((key) => freshness[key]?.status === 'stale'),
    sourceFailureCount: new Set(failedSources).size,
    sourceFailures: [...new Set(failedSources)],
    newsProviderStatuses: (context.marketNews?.providerStatuses || []).map((provider) => ({
      id: cleanString(provider.id, 80),
      sourceName: cleanString(provider.sourceName, 100),
      providerReachable: provider.providerReachable === true,
      fetchStatus: cleanString(provider.fetchStatus, 20) || 'unknown',
      lastAttemptAt: cleanString(provider.lastAttemptAt, 40),
      lastSuccessfulFetchAt: cleanString(provider.lastSuccessfulFetchAt, 40),
      articlesReturned: Number(provider.articlesReturned || 0),
      normalizedArticles: Number(provider.normalizedArticles || 0),
      validatedArticles: Number(provider.validatedArticles || 0),
      freshEligibleArticles: Number(provider.freshEligibleArticles || 0),
      relevantArticles: Number(provider.relevantArticles || 0),
      validButIrrelevantArticles: Number(provider.validButIrrelevantArticles || 0),
      rejectionReasons: provider.rejectionReasons && typeof provider.rejectionReasons === 'object'
        ? provider.rejectionReasons
        : {},
      exclusionReasons: provider.exclusionReasons && typeof provider.exclusionReasons === 'object'
        ? provider.exclusionReasons
        : {},
      ingestionStatus: cleanString(provider.status, 40) || 'unknown',
    })),
    benchmarkComparisonAvailable: false,
    limitations: [
      ...(failedSources.length ? [`Unavailable sources: ${[...new Set(failedSources)].join(', ')}; market coverage may be incomplete.`] : []),
      ...(noArticleSources.length ? [`Sources reached but no usable relevant articles were ingested: ${[...new Set(noArticleSources)].join(', ')}.`] : []),
      ...(context.marketContext?.error ? ['Market index provider could not be reached.'] : []),
      ...(context.marketNews?.error ? ['Market news providers could not be reached.'] : []),
      BENCHMARK_UNAVAILABLE_MESSAGE,
      ...(context.contextNotes || []),
      ...(context.freshness?.market?.observationStatus === 'previous-session'
        ? ['Index data is from the previous completed trading session, not live data.']
        : []),
      ...(context.freshness?.market?.observationStatus === 'stale'
        ? ['Index observations are older than the expected trading-session window; daily values are not live.']
        : []),
      ...(context.freshness?.portfolio?.observationStatus === 'delayed'
        ? ['One or more fund NAV observations are delayed relative to the expected business-day update frequency.']
        : []),
      ...(context.freshness?.portfolio?.observationStatus === 'stale'
        ? ['One or more fund NAV observations are older than the expected business-day update window.']
        : []),
    ].map((item) => cleanString(item, 180)).filter(Boolean).slice(0, 10),
    newsAsOf: context.marketNews?.fetchedAt || null,
  };
  const marketOverview = {
    headline: buildMarketHeadline(indices),
    asOf: marketDataAsOf,
    marketDataAsOf,
    lastObservedAt: marketLastObservedAt,
    fetchedAt: context.marketContext?.fetchedAt || null,
    lastAttemptAt: context.marketContext?.lastAttemptAt || null,
    generatedAt,
    newsFetchedAt: context.marketNews?.fetchedAt || null,
    dataMode: indices.length ? 'latest-available-daily' : 'unavailable',
    observationInterval: indices.length ? '1d' : null,
    isLive: false,
    sameSessionDate: indices.length > 1
      && indices.every((index) => index.sessionDate)
      && new Set(indices.map((index) => index.sessionDate)).size === 1,
    marketMood: deriveMarketMood(indices),
    observationStatus: freshness.market?.observationStatus || 'unavailable',
    indices,
  };

  return {
    summary,
    cards,
    marketOverview,
    marketNews: trustedNews,
    dataQuality,
    benchmarkComparison: {
      available: false,
      message: BENCHMARK_UNAVAILABLE_MESSAGE,
      reason: 'Comparable portfolio and benchmark returns for the same defined period are not available.',
    },
  };
}

function buildInsightContext(enrichedContext, ruleBasedFallback) {
  return {
    factsIncluded: true,
    marketContextIncluded: Boolean(enrichedContext.marketContext?.included),
    marketSources: enrichedContext.marketContext?.sources || [],
    marketFetchedAt: enrichedContext.marketContext?.fetchedAt || null,
    marketDataAsOf: enrichedContext.marketContext?.marketDataAsOf || null,
    marketLastAttemptAt: enrichedContext.marketContext?.lastAttemptAt || null,
    marketFreshness: enrichedContext.freshness?.market?.status || 'unavailable',
    marketProviderStatuses: enrichedContext.marketContext?.providerStatuses || [],
    newsIncluded: Boolean(enrichedContext.marketNews?.included),
    newsSources: [...new Set((enrichedContext.marketNews?.articles || [])
      .flatMap((article) => (article.sources || []).map((source) => source.sourceName))
      .concat((enrichedContext.marketNews?.articles || []).map((article) => article.sourceName)))],
    newsFetchedAt: enrichedContext.marketNews?.fetchedAt || null,
    newsLastAttemptAt: enrichedContext.marketNews?.lastAttemptAt || null,
    newsFreshness: enrichedContext.freshness?.news?.status || 'unavailable',
    newsProviderStatuses: enrichedContext.marketNews?.providerStatuses || [],
    portfolioFreshness: enrichedContext.freshness?.portfolio?.status || 'unavailable',
    dataAvailability: enrichedContext.dataAvailability || {},
    ruleBasedFallback,
    categoryInference: true,
  };
}

function refreshCachedInsightMetadata(cachedInsight, submittedSchemeCodes, enrichedContext) {
  const updated = normalizeInsightPayload({
    summary: cachedInsight.summary,
    cards: cachedInsight.cards,
  }, submittedSchemeCodes, enrichedContext);
  const generatedAt = cachedInsight.dataQuality?.generatedAt || cachedInsight.marketOverview?.generatedAt || null;
  return {
    ...cachedInsight,
    summary: updated.summary,
    marketOverview: { ...updated.marketOverview, generatedAt },
    cards: updated.cards,
    marketNews: updated.marketNews,
    dataQuality: { ...updated.dataQuality, generatedAt },
    benchmarkComparison: updated.benchmarkComparison,
    context: buildInsightContext(enrichedContext, cachedInsight.context?.ruleBasedFallback === true),
  };
}

function buildPortfolioFallback(enrichedContext) {
  const facts = enrichedContext?.facts || {};
  const totals = facts.totals || {};
  const cards = [];
  const hasNumber = (value) => value !== null && value !== undefined && Number.isFinite(Number(value));

  if (hasNumber(totals.currentValue) && hasNumber(totals.investedAmount) && hasNumber(totals.totalProfitLoss)) {
    cards.push({
      type: 'performance',
      title: 'Portfolio value snapshot',
      severity: 'neutral',
      message: `Current value is ${formatRupees(totals.currentValue)} against ${formatRupees(totals.investedAmount)} recorded principal; the calculated difference is ${formatRupees(totals.totalProfitLoss)}. This is not annualized and has no defined comparison period.`,
      relatedSchemes: [],
    });
  }

  const concentration = facts.concentration || {};
  if (hasNumber(concentration.largestAllocationPct)
    && Number(concentration.largestAllocationPct) >= 45
    && concentration.largestSchemeName) {
    const allocationPct = Number(concentration.largestAllocationPct);
    cards.push({
      type: 'concentration',
      title: 'Largest mutual fund allocation',
      severity: 'caution',
      message: `${String(concentration.largestSchemeName).slice(0, 120)} represents ${allocationPct.toFixed(1)}% of current portfolio value. The documented high single-fund allocation threshold is 45%; this does not establish underlying stock, sector, or overlap concentration.`,
      relatedSchemes: hasNumber(concentration.largestSchemeCode) ? [Number(concentration.largestSchemeCode)] : [],
    });
  }

  if (!cards.length) return null;
  return {
    summary: 'No high-confidence portfolio-specific insights were identified from currently available market developments.',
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
        'Portfolio snapshot shown because no high-confidence AI insight met the available evidence threshold.',
        ...(enrichedContext?.contextNotes || []),
      ].slice(0, 10),
    },
  };
}

function buildNoInsightFallback() {
  return {
    summary: 'No high-confidence portfolio-specific insights were identified from currently available market developments.',
    cards: [],
  };
}

function buildVerifiedPortfolioSummary(facts = {}) {
  const totals = facts.totals || {};
  const isFiniteValue = (value) => (
    value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))
  );
  const parts = [];

  if (isFiniteValue(totals.currentValue)) {
    const valuationDate = cleanString(facts.asOfDate, 24);
    const asOf = valuationDate ? ` as of ${valuationDate}` : '';
    if (isFiniteValue(totals.investedAmount) && isFiniteValue(totals.totalProfitLoss)) {
      parts.push(`Portfolio value is ${formatRupees(totals.currentValue)}${asOf}, against recorded principal of ${formatRupees(totals.investedAmount)}; the calculated difference is ${formatRupees(totals.totalProfitLoss)} and is not annualized.`);
    } else {
      parts.push(`Portfolio value is ${formatRupees(totals.currentValue)}${asOf}.`);
    }
  } else {
    parts.push('A current portfolio valuation is unavailable.');
  }

  const largestAllocationPct = isFiniteValue(facts.concentration?.largestAllocationPct)
    ? Number(facts.concentration.largestAllocationPct)
    : null;
  if (largestAllocationPct !== null && largestAllocationPct >= 0) {
    parts.push(`The largest fund represents ${largestAllocationPct.toFixed(1)}% of current value; this is fund allocation, not underlying stock concentration.`);
  }

  return parts.join(' ');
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

    if (!defaultAIExecutionService.isConfigured()) {
      return res.status(503).json({
        error: 'AI portfolio insights are not configured',
        message: 'AI insights are temporarily busy. Please try again in a moment.',
      });
    }

    const refreshRequested = refresh === true;
    const enrichedContext = await buildEnrichedPortfolioContext(portfolioDetails, { refresh: refreshRequested });
    const newsCacheVersion = enrichedContext.marketNews?.fetchedAt || 'news-empty';
    const marketCacheVersion = enrichedContext.marketContext?.marketDataAsOf || 'market-unavailable';
    const freshnessVersion = `${enrichedContext.freshness?.market?.status || 'unknown'}:${enrichedContext.freshness?.news?.status || 'unknown'}`;
    const freshCacheKey = `${req.user.id}:${portfolioHash}:${cacheDate}:${newsCacheVersion}:${marketCacheVersion}:${freshnessVersion}`;
    const submittedSchemeCodes = new Set(portfolioDetails.schemes.map((scheme) => scheme.scheme_code));
    if (!refreshRequested && insightCache.has(freshCacheKey)) {
      const cachedInsight = refreshCachedInsightMetadata(
        insightCache.get(freshCacheKey),
        submittedSchemeCodes,
        enrichedContext,
      );
      insightCache.delete(freshCacheKey);
      setCachedInsight(freshCacheKey, cachedInsight);
      return res.json(cachedInsight);
    }
    const prompt = buildPortfolioPrompt(enrichedContext);
    const systemPrompt = buildPortfolioSystemPrompt();
    const insightResult = await defaultAIExecutionService.generatePortfolioInsight({
      prompt,
      systemPrompt,
    });
    let rawInsight = filterUnsupportedFinancialCards(
      parseModelJson(insightResult.reply),
      enrichedContext,
    );
    let ruleBasedFallback = false;
    if (!hasUsableInsightContent(rawInsight)) {
      const fallbackInsight = buildPortfolioFallback(enrichedContext);
      if (fallbackInsight) {
        rawInsight = fallbackInsight;
        ruleBasedFallback = true;
      } else {
        rawInsight = buildNoInsightFallback();
        ruleBasedFallback = true;
      }
    }
    const parsedInsight = normalizeInsightPayload(
      rawInsight,
      submittedSchemeCodes,
      enrichedContext,
    );
    if (ruleBasedFallback) {
      parsedInsight.dataQuality.limitations = [
        'Portfolio snapshot shown because no high-confidence AI insight met the available evidence threshold.',
        ...parsedInsight.dataQuality.limitations,
      ].slice(0, 10);
    }

    const responseBody = sanitizeApiPayload({
      summary: parsedInsight.summary,
      marketOverview: parsedInsight.marketOverview,
      cards: parsedInsight.cards,
      marketNews: parsedInsight.marketNews,
      dataQuality: parsedInsight.dataQuality,
      benchmarkComparison: parsedInsight.benchmarkComparison,
      provider: ruleBasedFallback ? 'portfolio-rules' : insightResult.provider,
      model: ruleBasedFallback ? 'deterministic-fallback' : insightResult.model,
      portfolioHash,
      context: buildInsightContext(enrichedContext, ruleBasedFallback),
    });
    setCachedInsight(freshCacheKey, responseBody);

    return res.json(responseBody);
  } catch (error) {
    const status = error?.status && Number.isInteger(error.status) ? error.status : 500;
    console.error('[portfolioInsight] failure', {
      name: error?.name || 'Error',
      code: typeof error?.code === 'string' ? error.code : 'UNKNOWN',
      status,
      message: typeof error?.message === 'string' ? error.message : 'Unknown error',
      retryAfterSeconds: Number.isFinite(error?.retryAfterSeconds)
        ? error.retryAfterSeconds
        : null,
      method: req.method,
      path: req.originalUrl || req.path,
      url: req.get('host')
        ? `${req.protocol}://${req.get('host')}${req.originalUrl || req.path}`
        : req.originalUrl || req.path,
      aiApiUrl: typeof error?.url === 'string' ? error.url : null,
      stack: typeof error?.stack === 'string' ? error.stack : null,
    });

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
router.buildMacroObservationCards = buildMacroObservationCards;
router.filterUnsupportedFinancialCards = filterUnsupportedFinancialCards;
router.parseModelJson = parseModelJson;
router.filterUncitedMarketCards = filterUncitedMarketCards;
router.filterUnsupportedFinancialCards = filterUnsupportedFinancialCards;
router.hasUsableInsightContent = hasUsableInsightContent;
router.refreshCachedInsightMetadata = refreshCachedInsightMetadata;
router.sanitizeApiPayload = sanitizeApiPayload;
module.exports = router;
