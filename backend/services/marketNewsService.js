const axios = require('axios');

const DEFAULT_REFRESH_MS = 45 * 60 * 1000;
const DEFAULT_REQUEST_TIMEOUT_MS = 5000;
const MAX_ARTICLES = 30;
const MAX_FEED_ITEMS = 100;
const MAX_TITLE_LENGTH = 240;
const MAX_SUMMARY_LENGTH = 1000;
const DEFAULT_DUPLICATE_SIMILARITY = 0.86;
const MAX_ARTICLE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const SOURCE_PROVIDERS = [
  {
    id: 'rbi',
    sourceName: 'Reserve Bank of India',
    sourceUrl: 'https://www.rbi.org.in/',
    feedUrl: 'https://rbi.org.in/pressreleases_rss.xml',
    reliability: 'official',
  },
  {
    id: 'economic-times',
    sourceName: 'The Economic Times',
    sourceUrl: 'https://economictimes.indiatimes.com/markets/stocks',
    feedUrl: 'https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms',
    reliability: 'publisher',
  },
  {
    id: 'moneycontrol',
    sourceName: 'Moneycontrol',
    sourceUrl: 'https://www.moneycontrol.com/',
    feedUrl: 'https://www.moneycontrol.com/rss/marketreports.xml',
    reliability: 'publisher',
  },
  {
    id: 'mint-market',
    sourceName: 'Mint',
    sourceUrl: 'https://www.livemint.com/market',
    feedUrl: 'https://www.livemint.com/rss/markets',
    reliability: 'publisher',
    promptSummaryAllowed: false,
    usageTerms: 'RSS content is for personal, non-commercial use only.',
  },
];

const TOPIC_PATTERNS = [
  ['RBI monetary policy', /\b(RBI|monetary policy|repo rate|reverse repo)\b/i],
  ['SEBI and fund regulation', /\b(SEBI|Securities and Exchange Board|mutual fund regulations?|fund rules)\b/i],
  ['Liquidity conditions', /\b(liquidity conditions?|system liquidity|liquidity deficit|liquidity surplus)\b/i],
  ['Inflation', /\b(inflation|CPI|consumer price)\b/i],
  ['Interest rates', /\b(interest rates?|bond yields?|yields?|repo rate|bank rate|policy rate)\b/i],
  ['GDP and economic growth', /\b(GDP|economic growth|growth rate)\b/i],
  ['FII/FPI flows', /\b(FII|FPI|foreign institutional|foreign portfolio)\b/i],
  ['DII flows', /\b(DII|domestic institutional)\b/i],
  ['Mutual fund flows', /\b(mutual fund flows?|fund inflows?|fund outflows?|AMFI (?:data|flows?)|AUM (?:growth|rises?|falls?|declines?)|assets under management)\b/i],
  ['SIP trends', /\b(SIP|systematic investment)\b/i],
  ['Equity markets', /\b(equity|stocks?|Nifty|Sensex|indices|market)\b/i],
  ['Debt markets', /\b(debt markets?|bond markets?|bonds?|gilts?|government securities|corporate bonds?)\b/i],
  ['Corporate earnings', /\b(earnings?|results?|profit|revenue)\b/i],
  ['Banking', /\b(banks?|banking|RBI)\b/i],
  ['Information technology', /\b(information technology|IT services?|HCL|TCS|Infosys|Wipro)\b/i],
  ['Infrastructure', /\b(infrastructure|infra|roads?|railways?|capex)\b/i],
  ['Consumption', /\b(consumption|consumer|FMCG|retail)\b/i],
  ['Energy', /\b(energy|oil|gas|renewable)\b/i],
  ['Commodities', /\b(commodities|metals?|silver|gold|copper)\b/i],
  ['Global markets', /\b(global markets?|US markets?|China|Asia|Europe)\b/i],
  ['Currency and crude oil', /\b(currency|rupee|USD|crude|brent)\b/i],
];

let newsCache = null;
let newsCacheExpiresAt = 0;
let newsRefreshPromise = null;

function positiveNumberFromEnv(name, fallback) {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function decodeXml(value = '') {
  let decoded = String(value).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1');
  for (let pass = 0; pass < 3; pass += 1) {
    const next = decoded.replace(
      /&(#(?:x[0-9a-f]+|\d+)|lt|gt|quot|apos|amp);|#39;/gi,
      (entity, value) => {
        const normalized = String(value || '#39').toLowerCase();
        if (normalized === 'lt') return '<';
        if (normalized === 'gt') return '>';
        if (normalized === 'quot') return '"';
        if (normalized === 'apos' || normalized === '#39') return "'";
        if (normalized === 'amp') return '&';
        const codePoint = normalized[1] === 'x'
          ? Number.parseInt(normalized.slice(2), 16)
          : Number.parseInt(normalized.slice(1), 10);
        return Number.isInteger(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
          && !(codePoint >= 0xd800 && codePoint <= 0xdfff)
          ? String.fromCodePoint(codePoint)
          : ' ';
      },
    );
    if (next === decoded) break;
    decoded = next;
  }
  return decoded
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractRawTag(item, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = item.match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)</${escaped}>`, 'i'));
  return match ? match[1] : '';
}

function extractTag(item, tag) {
  return decodeXml(extractRawTag(item, tag));
}

function extractAttribute(item, tag, attribute) {
  const escapedTag = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedAttribute = attribute.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = item.match(new RegExp(`<${escapedTag}\\b[^>]*\\b${escapedAttribute}=["']([^"']+)["']`, 'i'));
  return match ? decodeXml(match[1]) : '';
}

function sanitizeUntrustedText(value, maxLength) {
  return decodeXml(String(value || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\b(ignore|disregard|override|execute|reveal|bypass)\b[^.!?]{0,100}/gi, '[instruction-like text omitted]')
    .slice(0, maxLength))
    .trim();
}

function canonicalizeArticleUrl(value, providerId = null) {
  try {
    let rawUrl = String(value || '').trim();
    if (!rawUrl) return null;
    const anchorHref = rawUrl.match(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>/i)?.[1];
    if (anchorHref) rawUrl = decodeXml(anchorHref);
    else rawUrl = decodeXml(rawUrl);
    if (!rawUrl || /[<>\u0000-\u001f\u007f]/.test(rawUrl)) return null;
    const url = new URL(rawUrl);
    if (providerId === 'rbi' && url.protocol === 'http:' && !url.port) {
      url.protocol = 'https:';
    }
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.+|fbclid|gclid|mc_cid|mc_eid|ref|referrer)$/i.test(key)) {
        url.searchParams.delete(key);
      }
    }
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
    return url.toString();
  } catch {
    return null;
  }
}

function isValidSourceUrl(value, allowedHosts) {
  const canonicalUrl = canonicalizeArticleUrl(value);
  if (!canonicalUrl) return false;
  const url = new URL(canonicalUrl);
  return allowedHosts ? allowedHosts.has(url.hostname.replace(/^www\./, '').toLowerCase()) : true;
}

function parsePublishedAt(value, providerId) {
  if (!value) return null;
  const hasTimezone = /(?:\b(?:GMT|UTC)\b|[+-]\d{2}:?\d{2})\s*$/i.test(String(value).trim());
  const normalizedValue = providerId === 'rbi' && !hasTimezone
    ? `${String(value).trim()} +0530`
    : value;
  const date = new Date(normalizedValue);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function classifyArticle(title, summary) {
  const text = `${title} ${summary}`;
  const relevantTopics = TOPIC_PATTERNS
    .filter(([, pattern]) => pattern.test(text))
    .map(([topic]) => topic);
  const relevantSectors = [
    ['Banking', /\b(bank|banking|SBI|HDFC|ICICI)\b/i],
    ['Information technology', /\b(TCS|Infosys|Wipro|IT services|software)\b/i],
    ['Infrastructure', /\b(infrastructure|roads|railways|construction|cement)\b/i],
    ['Consumption', /\b(FMCG|retail|consumer|auto|automobiles)\b/i],
    ['Energy', /\b(energy|oil|gas|renewable|power)\b/i],
    ['Gold and silver', /\b(gold|silver)\b/i],
  ].filter(([, pattern]) => pattern.test(text)).map(([sector]) => sector);

  let sentiment = 'neutral';
  if (/\b(gain|rise|rally|surge|growth|positive|optimistic|strong|record high)\b/i.test(text)) sentiment = 'positive';
  if (/\b(fall|decline|drop|loss|weak|negative|cautious|risk|sell-off)\b/i.test(text)) sentiment = 'cautious';

  const isAnalystTarget = /\b(price target|target price|analyst(?:s)? target|broker(?:age)? target)\b/i.test(text)
    || (/\b(analyst|broker)\b/i.test(text) && /\b(upside|target)\b/i.test(text));
  let eventType = 'general-news';
  let eventLabel = 'Market news';
  if (isAnalystTarget) {
    eventType = 'analyst-price-target';
    eventLabel = 'Analyst estimate';
  } else if (/\b(company guidance|revenue guidance|earnings guidance|guides? for)\b/i.test(text)) {
    eventType = 'company-guidance';
    eventLabel = 'Company guidance';
  } else if (/\b(forecast|outlook|expects?|project(?:s|ed|ion)|estimate(?:s|d)?)\b/i.test(text)) {
    eventType = 'forecast';
    eventLabel = 'Forecast';
  } else if (/\b(realized|realised|actual|delivered|earned)\s+(?:a\s+)?(?:stock\s+)?returns?\b/i.test(text)) {
    eventType = 'realized-return';
    eventLabel = 'Reported realized return';
  } else if (/\b(results?|earnings|profit|revenue)\b/i.test(text)) {
    eventType = 'reported-results';
    eventLabel = 'Reported results';
  } else if (/\b(rose|fell|gained|lost|up \d|down \d|return(?:ed)?|rallied|declined|surged|dropped)\b/i.test(text)) {
    eventType = 'historical-performance';
    eventLabel = 'Reported historical movement';
  } else if (relevantTopics.some((topic) => [
    'RBI monetary policy',
    'SEBI and fund regulation',
    'Liquidity conditions',
    'Inflation',
    'Interest rates',
    'GDP and economic growth',
  ].includes(topic))) {
    eventType = 'policy-or-economic-data';
    eventLabel = 'Policy or economic data';
  } else if (relevantTopics.includes('Equity markets') || relevantTopics.includes('Debt markets')) {
    eventType = 'market-movement';
    eventLabel = 'Market movement';
  }

  const eventSignificance = relevantTopics.some((topic) => [
    'RBI monetary policy',
    'SEBI and fund regulation',
    'Liquidity conditions',
    'Inflation',
    'GDP and economic growth',
    'Interest rates',
    'Mutual fund flows',
  ].includes(topic))
    ? 'high'
    : relevantTopics.some((topic) => ['Equity markets', 'Debt markets', 'FII/FPI flows', 'DII flows'].includes(topic))
      ? 'medium'
      : 'low';
  const macroSignificance = APPROVED_MACRO_EVENT_TYPES.has(eventType)
    || (eventType === 'historical-performance'
      && ['Mutual fund flows', 'FII/FPI flows', 'DII flows']
        .some((topic) => relevantTopics.includes(topic))
      && /\b(inflows?|outflows?|flows?)\b/i.test(text));
  const containsReportedNumber = /\b\d+(?:,\d+)*(?:\.\d+)?\s*(?:%|crore|lakh|basis points?|bps|bn|million|billion)\b/i.test(text);
  return {
    category: relevantTopics.some((topic) => topic.includes('Debt') || topic === 'Interest rates') ? 'debt' : 'market',
    relevantSectors,
    relevantTopics,
    sentiment,
    eventType,
    eventLabel,
    eventSignificance,
    macroSignificance,
    containsReportedNumber,
  };
}

const HIGH_RELEVANCE_TOPICS = new Set([
  'RBI monetary policy',
  'SEBI and fund regulation',
  'Liquidity conditions',
  'Inflation',
  'Interest rates',
  'Debt markets',
  'Mutual fund flows',
  'SIP trends',
  'GDP and economic growth',
]);
const PRIORITY_MACRO_TOPICS = new Set([
  'RBI monetary policy',
  'SEBI and fund regulation',
  'Liquidity conditions',
  'Inflation',
  'Interest rates',
  'Debt markets',
  'Mutual fund flows',
]);
const SIGNIFICANT_MACRO_RELEVANCE_SCORE = 160;
const HIGH_RELEVANCE_SCORE = 100;
const MEDIUM_RELEVANCE_SCORE = 65;
const WEAK_HEADLINE_PENALTY = 100;
const TOPIC_DIVERSITY_PENALTY = 10_000;
const PUBLISHER_DIVERSITY_PENALTY = 500;
const RANKING_WEAK_HEADLINE = /\b(?:chris wood|investor(?:s)? (?:views?|opinions?|commentary|outlook)|analyst(?:s)? (?:views?|opinions?|commentary|outlook)|commodity commentary|gold commentary|stock rankings?|return rankings?|listicles?|top stocks?|technical analysis|chart patterns?|support and resistance)\b/i;
const MACRO_CARD_TOPICS = new Set([
  'RBI monetary policy',
  'SEBI and fund regulation',
  'Liquidity conditions',
  'Inflation',
  'Interest rates',
  'Debt markets',
  'Mutual fund flows',
  'FII/FPI flows',
  'DII flows',
]);
const APPROVED_MACRO_EVENT_TYPES = new Set([
  'policy-or-economic-data',
  'macro-event',
  'market-structure',
]);
const POLICY_MACRO_TOPICS = new Set([
  'RBI monetary policy',
  'SEBI and fund regulation',
  'Liquidity conditions',
  'Inflation',
  'Interest rates',
  'Debt markets',
  'GDP and economic growth',
]);
const FLOW_MACRO_TOPICS = new Set([
  'Mutual fund flows',
  'FII/FPI flows',
  'DII flows',
]);
const MEDIUM_RELEVANCE_TOPICS = new Set(['FII/FPI flows', 'DII flows', 'Equity markets']);
const LOW_VALUE_HEADLINE = /\b(list(?:icle)?|top[- ]?(?:\d+|ten)|best[- ]performing|best\s+(?:funds?|stocks?)|stock tips?|stock picks?|stock[- ]watch|stocks? to (?:buy|sell)|multibagger|return rankings?|rankings?|IPO|price target|analyst(?:s)?(?: target| commentary| recommendation)?|analysts?[- ]roundups?|celebrity[- ]investors?|investor opinions?|dividend(?:s| growth| yield)?|commodity commentary|gold price commentary|silver price commentary|technical analysis|chart patterns?|support and resistance)\b/i;
const MACRO_OPINION_OR_ASSET_COMMENTARY = /\b(?:investor opinions?|celebrity investor views?|analyst opinions?|asset[- ]price commentary|(?:gold|silver|commodity|commodities|crude|oil) prices? commentary|gold price|silver price|commodity commentary)\b|\b(?:investor|analyst|celebrity investor)s?\b.{0,50}\b(?:opinion|view|believes?|thinks?|prefers?|expects?|says?|recommends?)\b/i;
const COMPANY_ONLY_EVENT_TYPES = new Set([
  'analyst-price-target',
  'company-guidance',
  'forecast',
  'reported-results',
  'realized-return',
  'historical-performance',
]);

function scoreArticleRelevance(article) {
  const topics = new Set((article.relevantTopics || []).map(String));
  const text = `${article.title || ''} ${article.summary || ''}`;
  const hasHighTopic = [...HIGH_RELEVANCE_TOPICS].some((topic) => topics.has(topic));
  const hasMediumTopic = [...MEDIUM_RELEVANCE_TOPICS].some((topic) => topics.has(topic));
  const isBroadEquityEvent = topics.has('Equity markets')
    && /\b(Nifty|Sensex|broad market|equity market|stock market|indices|market indices)\b/i.test(text);
  const hasPriorityTopic = [...PRIORITY_MACRO_TOPICS].some((topic) => topics.has(topic));
  let score = hasPriorityTopic
    ? SIGNIFICANT_MACRO_RELEVANCE_SCORE
    : (hasHighTopic ? HIGH_RELEVANCE_SCORE : (hasMediumTopic && isBroadEquityEvent ? MEDIUM_RELEVANCE_SCORE : 0));

  if (RANKING_WEAK_HEADLINE.test(text) || LOW_VALUE_HEADLINE.test(text)) {
    score = Math.max(0, score - WEAK_HEADLINE_PENALTY);
  }
  if (COMPANY_ONLY_EVENT_TYPES.has(article.eventType)) score = Math.max(0, score - 55);
  return score;
}

function scoreArticleQuality(article) {
  const freshness = Number(article.rankingFactors?.freshness)
    || (article.articleFreshness === 'fresh' ? 25 : article.articleFreshness === 'recent' ? 15 : 5);
  const source = article.sourceReliability === 'official' || article.verificationStatus === 'official-source'
    ? 25
    : article.sourceConfidence === 'high' ? 18 : 10;
  const significance = article.eventSignificance === 'high' ? 20
    : article.eventSignificance === 'medium' ? 12 : 5;
  const titleQuality = String(article.title || '').trim().length >= 16 ? 4 : 0;
  return freshness + source + significance + titleQuality;
}

function getArticleDiversityTheme(article) {
  const topics = (article?.relevantTopics || []).map(String);
  return topics.find((topic) => HIGH_RELEVANCE_TOPICS.has(topic))
    || topics.find((topic) => MEDIUM_RELEVANCE_TOPICS.has(topic))
    || topics[0]
    || 'general';
}

function hasQualifyingMacroEvidence(article) {
  if (!article) return false;
  const topics = new Set((article.relevantTopics || []).map(String));
  const text = `${article.title || ''} ${article.summary || ''}`;
  if (LOW_VALUE_HEADLINE.test(text) || MACRO_OPINION_OR_ASSET_COMMENTARY.test(text)) return false;
  const hasPolicyTopic = [...POLICY_MACRO_TOPICS].some((topic) => topics.has(topic));
  const hasFlowTopic = [...FLOW_MACRO_TOPICS].some((topic) => topics.has(topic));
  if (article.macroSignificance === true) {
    return hasPolicyTopic || hasFlowTopic;
  }
  if (APPROVED_MACRO_EVENT_TYPES.has(article.eventType)) {
    if (article.eventType === 'market-structure') {
      return /\b(?:market structure|trading structure|settlement cycle|market-wide circuit|trading mechanism)\b/i.test(text);
    }
    return hasPolicyTopic || (article.eventType === 'macro-event' && hasFlowTopic);
  }
  return false;
}

function isMacroMarketArticle(article) {
  if (!article || article.sourceConfidence !== 'high'
    || !['official', 'publisher'].includes(article.sourceReliability)
    || !canonicalArticleKey(article.sourceUrl)) return false;
  if (LOW_VALUE_HEADLINE.test(`${article.title || ''} ${article.summary || ''}`)) return false;
  if (MACRO_OPINION_OR_ASSET_COMMENTARY.test(`${article.title || ''} ${article.summary || ''}`)
    || ['opinion', 'investor-opinion', 'asset-price', 'commodity-commentary'].includes(article.eventType)) return false;
  if (!SOURCE_PROVIDERS.some((provider) => isValidSourceUrl(article.sourceUrl, new Set([
    new URL(provider.sourceUrl).hostname.replace(/^www\./, '').toLowerCase(),
  ])))) return false;
  const text = `${article.title || ''} ${article.summary || ''}`;
  if (COMPANY_ONLY_EVENT_TYPES.has(article.eventType) && article.eventType !== 'historical-performance') return false;
  const topics = new Set((article.relevantTopics || []).map(String));
  const broadMarketMovement = /\b(Nifty|Sensex|broad market|equity market|stock market|indices|market indices)\b/i.test(text)
    && /\b(fell|declined|dropped|rose|rallied|gained|closed|movement|trading)\b/i.test(text);
  if (article.eventType === 'historical-performance') {
    const aggregateFlow = ['Mutual fund flows', 'FII/FPI flows', 'DII flows']
      .some((topic) => topics.has(topic))
      && /\b(inflows?|outflows?|flows?)\b/i.test(text);
    return (topics.has('Equity markets') && broadMarketMovement) || aggregateFlow;
  }
  if (topics.has('SEBI and fund regulation')
    && !/\b(regulat(?:ion|ory)|rules?|circular|orders?|ban|penalt(?:y|ies)|action|compliance|guidelines?|norms|disclosures?|restrictions?)\b/i.test(text)) {
    return false;
  }
  if (!hasQualifyingMacroEvidence(article)) return false;
  const hasSpecificMacroTopic = [...MACRO_CARD_TOPICS].some((topic) => topics.has(topic));
  if (hasSpecificMacroTopic) return true;
  return topics.has('Equity markets')
    && /\b(?:market structure|trading structure|settlement cycle|market-wide circuit|trading mechanism)\b/i.test(text)
    && broadMarketMovement
    && ['market-movement', 'historical-performance'].includes(article.eventType);
}

function parseFeedXmlDetailed(xml, provider, fetchedAt, now) {
  const rawItems = String(xml).match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) || [];
  const items = rawItems.slice(0, MAX_FEED_ITEMS);
  const allowedHosts = new Set([provider.sourceUrl
    ? new URL(provider.sourceUrl).hostname.replace(/^www\./, '').toLowerCase()
    : '']);
  let normalizedArticleCount = 0;
  let validatedArticleCount = 0;
  let freshEligibleArticleCount = 0;
  const rejectionReasons = {};
  const exclusionReasons = {};
  const countReason = (target, reason) => {
    target[reason] = (target[reason] || 0) + 1;
  };
  const articles = items.map((item) => {
    const title = sanitizeUntrustedText(extractTag(item, 'title'), MAX_TITLE_LENGTH);
    const summary = sanitizeUntrustedText(
      extractTag(item, 'description') || extractTag(item, 'content:encoded') || extractTag(item, 'summary'),
      MAX_SUMMARY_LENGTH,
    );
    const rawLink = extractRawTag(item, 'link');
    const linkHref = rawLink.match(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>/i)?.[1];
    const rawUrl = linkHref
      ? decodeXml(linkHref)
      : decodeXml(rawLink) || extractTag(item, 'guid') || extractAttribute(item, 'guid', 'href');
    const rawPublishedAt = extractTag(item, 'pubDate')
      || extractTag(item, 'published')
      || extractTag(item, 'dc:date')
      || extractTag(item, 'date');
    const sourceUrl = canonicalizeArticleUrl(rawUrl, provider.id);
    const publishedAt = parsePublishedAt(rawPublishedAt, provider.id);
    if (title && rawUrl && rawPublishedAt) normalizedArticleCount += 1;
    if (!title) {
      countReason(rejectionReasons, 'missing-title');
      return null;
    }
    if (!sourceUrl) {
      countReason(rejectionReasons, rawUrl ? 'invalid-url' : 'missing-url');
      return null;
    }
    if (!publishedAt) {
      countReason(rejectionReasons, rawPublishedAt ? 'invalid-publication-date' : 'missing-publication-date');
      return null;
    }
    if (!isValidSourceUrl(sourceUrl, allowedHosts)) {
      countReason(rejectionReasons, 'untrusted-source-host');
      return null;
    }
    const ageMs = now.getTime() - new Date(publishedAt).getTime();
    if (ageMs < -48 * 60 * 60 * 1000) {
      countReason(rejectionReasons, 'publication-date-too-far-in-future');
      return null;
    }
    validatedArticleCount += 1;
    if (ageMs > MAX_ARTICLE_AGE_MS) {
      countReason(exclusionReasons, 'published-too-old');
      return null;
    }
    freshEligibleArticleCount += 1;
    const hash = `${provider.id}:${sourceUrl}`;
    const id = require('crypto').createHash('sha256').update(hash).digest('hex').slice(0, 18);
    const ageHours = Math.max(0, ageMs / (60 * 60 * 1000));
    const freshnessBand = ageHours <= 24 ? 'fresh' : ageHours <= 72 ? 'recent' : 'older';
    const freshnessWeight = ageHours <= 24 ? 25 : ageHours <= 72 ? 15 : 5;
    const classified = classifyArticle(title, summary);
    const sourceWeight = provider.reliability === 'official' ? 25 : 18;
    const significanceWeight = classified.eventSignificance === 'high'
      ? 20
      : classified.eventSignificance === 'medium' ? 12 : 5;
    const topicRelevanceWeight = classified.relevantTopics.length ? 45 : 0;
    const generalMarketRelevanceWeight = classified.relevantTopics.length ? 5 : 0;
    const regulatoryPolicyBonus = provider.reliability === 'official'
      && classified.relevantTopics.some((topic) => [
        'RBI monetary policy',
        'Inflation',
        'Interest rates',
        'GDP and economic growth',
      ].includes(topic))
      ? 10
      : 0;
    const titleQuality = title.length >= 16 ? 4 : 0;
    return {
      id,
      title,
      summary,
      sourceName: provider.sourceName,
      sourceUrl,
      publishedAt,
      fetchedAt,
      ...classified,
      relevantFundCategories: [],
      relevanceLevel: 'general',
      sourceConfidence: 'high',
      sourceConfidenceReason: 'Publisher or regulator RSS attribution and the article host were validated; this does not independently fact-check the report.',
      articleFreshness: freshnessBand,
      sourceReliability: provider.reliability || 'publisher',
      promptSummaryAllowed: provider.promptSummaryAllowed !== false,
      sources: [{
        sourceName: provider.sourceName,
        sourceUrl,
        publishedAt,
        verificationStatus: provider.reliability === 'official' ? 'official-source' : 'publisher-rss',
      }],
      corroboratingSources: [],
      rankingScore: topicRelevanceWeight + freshnessWeight + sourceWeight + significanceWeight
        + generalMarketRelevanceWeight + regulatoryPolicyBonus + titleQuality,
      rankingFactors: {
        sourceCredibility: sourceWeight,
        freshness: freshnessWeight,
        eventSignificance: significanceWeight,
        topicRelevance: topicRelevanceWeight,
        directPortfolioExposure: 0,
        indirectCategoryExposure: 0,
        generalMarketRelevance: generalMarketRelevanceWeight,
        regulatoryAuthority: regulatoryPolicyBonus,
        titleQuality,
      },
      verificationStatus: provider.reliability === 'official' ? 'official-source' : 'publisher-rss',
    };
  }).filter(Boolean);

  const relevantArticleCount = articles.filter((article) => article.relevantTopics.length > 0).length;
  const irrelevantEligibleArticleCount = freshEligibleArticleCount - relevantArticleCount;
  return {
    articles,
    rawArticleCount: rawItems.length,
    normalizedArticleCount,
    validatedArticleCount,
    freshEligibleArticleCount,
    relevantArticleCount,
    validButIrrelevantArticleCount: irrelevantEligibleArticleCount,
    rejectionReasons,
    exclusionReasons,
  };
}

function parseFeedXml(xml, provider, fetchedAt, now) {
  return parseFeedXmlDetailed(xml, provider, fetchedAt, now).articles;
}

async function fetchProvider(provider, fetchedAt, now) {
  const timeout = Math.min(30_000, positiveNumberFromEnv(
    'MARKET_NEWS_REQUEST_TIMEOUT_MS',
    DEFAULT_REQUEST_TIMEOUT_MS,
  ));
  const response = await axios.get(provider.feedUrl, {
    timeout,
    maxContentLength: 2 * 1024 * 1024,
    maxRedirects: 2,
    headers: { 'User-Agent': 'MF-Tracker/1.0 market-news-reader' },
  });
  return parseFeedXmlDetailed(response.data, provider, fetchedAt, now);
}

function normalizeTitle(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function titleSimilarity(left, right) {
  const stopWords = new Set(['a', 'an', 'and', 'as', 'at', 'for', 'from', 'in', 'is', 'of', 'on', 'or', 'the', 'to', 'with']);
  const leftWords = new Set(normalizeTitle(left).split(/\s+/).filter((word) => word.length > 2 && !stopWords.has(word)));
  const rightWords = new Set(normalizeTitle(right).split(/\s+/).filter((word) => word.length > 2 && !stopWords.has(word)));
  if (leftWords.size < 4 || rightWords.size < 4) return 0;
  const intersection = [...leftWords].filter((word) => rightWords.has(word)).length;
  const union = new Set([...leftWords, ...rightWords]).size;
  return union ? intersection / union : 0;
}

function sourceRecord(article) {
  return {
    sourceName: article.sourceName,
    sourceUrl: article.sourceUrl,
    publishedAt: article.publishedAt,
    verificationStatus: article.verificationStatus,
  };
}

function sourceAuthority(article) {
  if (article.sourceReliability === 'official' || article.verificationStatus === 'official-source') return 2;
  if (article.sourceReliability === 'publisher' || article.verificationStatus === 'publisher-rss') return 1;
  return 0;
}

function canonicalArticleKey(value) {
  const canonical = canonicalizeArticleUrl(value);
  if (!canonical) return '';
  const url = new URL(canonical);
  url.hostname = url.hostname.replace(/^www\./, '');
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString();
}

function preferArticle(left, right) {
  const timeDifference = Math.abs(new Date(left.publishedAt) - new Date(right.publishedAt));
  const authorityDifference = sourceAuthority(left) - sourceAuthority(right);
  if (authorityDifference && timeDifference <= 48 * 60 * 60 * 1000) {
    return authorityDifference > 0 ? left : right;
  }
  return new Date(left.publishedAt) >= new Date(right.publishedAt) ? left : right;
}

function deduplicateArticles(articles) {
  const threshold = Math.min(1, Math.max(0.5, positiveNumberFromEnv(
    'MARKET_NEWS_DUPLICATE_SIMILARITY_THRESHOLD',
    DEFAULT_DUPLICATE_SIMILARITY,
  )));
  const sorted = [...articles].sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
  const deduplicated = [];
  for (const article of sorted) {
    const urlKey = canonicalArticleKey(article.sourceUrl);
    const titleKey = normalizeTitle(article.title);
    const existing = deduplicated.find((candidate) => {
      const candidateUrl = canonicalArticleKey(candidate.sourceUrl);
      if (urlKey && urlKey === candidateUrl) return true;
      const hoursApart = Math.abs(new Date(article.publishedAt) - new Date(candidate.publishedAt)) / (60 * 60 * 1000);
      if (hoursApart > 36) return false;
      const candidateTitle = normalizeTitle(candidate.title);
      return titleKey === candidateTitle
        || titleSimilarity(titleKey, candidateTitle) >= threshold;
    });

    if (!existing) {
      deduplicated.push({ ...article, sources: article.sources || [sourceRecord(article)] });
      continue;
    }

    const records = [...(existing.sources || [sourceRecord(existing)]), ...(article.sources || [sourceRecord(article)])];
    const uniqueRecords = records.filter((record, index) => records.findIndex((other) => (
      canonicalArticleKey(other.sourceUrl) === canonicalArticleKey(record.sourceUrl)
    )) === index);
    const preferred = preferArticle(existing, article);
    Object.assign(existing, preferred, {
      sources: uniqueRecords,
      corroboratingSources: uniqueRecords.filter((record) => (
        canonicalArticleKey(record.sourceUrl) !== canonicalArticleKey(preferred.sourceUrl)
      )),
    });
  }
  return deduplicated.sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
}

function selectDiverseArticles(articles, limit = MAX_ARTICLES) {
  const remaining = articles.map((article) => {
    const relevanceScore = scoreArticleRelevance(article);
    const qualityScore = scoreArticleQuality(article);
    return {
      ...article,
      relevanceScore,
      qualityScore,
      rankingScore: relevanceScore * 100 + qualityScore,
    };
  });
  remaining.sort((a, b) => (
    Number(b.relevanceScore || 0) - Number(a.relevanceScore || 0)
    || Number(b.qualityScore || 0) - Number(a.qualityScore || 0)
    || new Date(b.publishedAt) - new Date(a.publishedAt)
  ));
  const publisherCounts = new Map();
  const topicCounts = new Map();
  const selected = [];
  while (remaining.length && selected.length < limit) {
    const candidates = remaining
      .map((article, index) => {
        const source = article.sourceName || 'Unknown';
        const topic = getArticleDiversityTheme(article);
        const topicCount = topicCounts.get(topic) || 0;
        const publisherCount = publisherCounts.get(source) || 0;
        return {
          article,
          index,
          source,
          topic,
          adjustedRankingScore: article.rankingScore
            - topicCount * TOPIC_DIVERSITY_PENALTY
            - publisherCount * PUBLISHER_DIVERSITY_PENALTY,
        };
      })
      .sort((left, right) => (
        right.adjustedRankingScore - left.adjustedRankingScore
        || right.article.relevanceScore - left.article.relevanceScore
        || right.article.qualityScore - left.article.qualityScore
        || new Date(right.article.publishedAt) - new Date(left.article.publishedAt)
        || left.index - right.index
      ));
    const chosen = candidates[0];
    const [article] = remaining.splice(chosen.index, 1);
    const source = article.sourceName || 'Unknown';
    publisherCounts.set(source, (publisherCounts.get(source) || 0) + 1);
    const topic = getArticleDiversityTheme(article);
    topicCounts.set(topic, (topicCounts.get(topic) || 0) + 1);
    const relevantReasons = (article.relevantTopics || [])
      .filter((topic) => HIGH_RELEVANCE_TOPICS.has(topic) || MEDIUM_RELEVANCE_TOPICS.has(topic))
      .slice(0, 2);
    const reasons = article.relevanceScore
      ? [`relevant to ${relevantReasons.join(' and ') || 'market developments'}`]
      : ['general market coverage'];
    if (article.sourceReliability === 'official' && article.eventType === 'policy-or-economic-data') {
      reasons.push('official regulatory source');
    }
    if (article.articleFreshness === 'fresh' || article.articleFreshness === 'recent') {
      reasons.push('recently published');
    }
    selected.push({
      ...article,
      rankingScore: chosen.adjustedRankingScore,
      selectionReason: `Selected for ${reasons.join('; ')}.`,
    });
  }
  return selected;
}

function safeProviderError(error) {
  if (error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT') return 'timeout';
  if (Number.isInteger(error?.response?.status)) return `http-${error.response.status}`;
  return 'unavailable';
}

function normalizeProviderResult(value) {
  if (Array.isArray(value)) {
    return {
      articles: value,
      rawArticleCount: value.length,
      normalizedArticleCount: value.length,
      validatedArticleCount: value.length,
      freshEligibleArticleCount: value.length,
      relevantArticleCount: value.filter((article) => article?.relevantTopics?.length > 0).length,
      validButIrrelevantArticleCount: value.filter((article) => !article?.relevantTopics?.length).length,
      rejectionReasons: {},
      exclusionReasons: {},
    };
  }
  const articles = Array.isArray(value?.articles) ? value.articles : [];
  return {
    articles,
    rawArticleCount: Number.isInteger(value?.rawArticleCount) ? value.rawArticleCount : articles.length,
    normalizedArticleCount: Number.isInteger(value?.normalizedArticleCount)
      ? value.normalizedArticleCount
      : articles.length,
    validatedArticleCount: Number.isInteger(value?.validatedArticleCount)
      ? value.validatedArticleCount
      : articles.length,
    freshEligibleArticleCount: Number.isInteger(value?.freshEligibleArticleCount)
      ? value.freshEligibleArticleCount
      : articles.length,
    relevantArticleCount: Number.isInteger(value?.relevantArticleCount)
      ? value.relevantArticleCount
      : articles.filter((article) => article?.relevantTopics?.length > 0).length,
    validButIrrelevantArticleCount: Number.isInteger(value?.validButIrrelevantArticleCount)
      ? value.validButIrrelevantArticleCount
      : articles.filter((article) => !article?.relevantTopics?.length).length,
    rejectionReasons: value?.rejectionReasons && typeof value.rejectionReasons === 'object'
      ? value.rejectionReasons
      : {},
    exclusionReasons: value?.exclusionReasons && typeof value.exclusionReasons === 'object'
      ? value.exclusionReasons
      : {},
  };
}

async function getMarketNews({
  refresh = false,
  now = new Date(),
  providers = SOURCE_PROVIDERS,
  providerFetcher = fetchProvider,
} = {}) {
  const refreshMs = positiveNumberFromEnv('MARKET_NEWS_REFRESH_MS', DEFAULT_REFRESH_MS);
  const resolvedProviders = String(process.env.MARKET_NEWS_DISABLE_MINT || '').toLowerCase() === 'true'
    ? providers.filter((provider) => provider.id !== 'mint-market')
    : providers;
  if (!refresh && newsCache && Date.now() < newsCacheExpiresAt) return newsCache;
  if (newsRefreshPromise) return newsRefreshPromise;

  const fetchedAt = now.toISOString();
  const previousCache = newsCache;
  newsRefreshPromise = (async () => {
    const results = await Promise.allSettled(resolvedProviders.map((provider) => providerFetcher(provider, fetchedAt, now)));
    const successful = results.filter((result) => result.status === 'fulfilled');
    const failed = results.filter((result) => result.status === 'rejected');
    const providerResults = results.map((result) => (
      result.status === 'fulfilled' ? normalizeProviderResult(result.value) : null
    ));
    const providerStatuses = results.map((result, index) => {
      const providerResult = providerResults[index];
      const fetchStatus = result.status === 'fulfilled' ? 'success' : 'failed';
      const previousStatus = previousCache?.providerStatuses?.find(
        (status) => status.id === resolvedProviders[index].id,
      );
      const ingestionStatus = fetchStatus === 'failed'
        ? 'fetch-failed'
        : providerResult.rawArticleCount === 0
          ? 'no-articles'
          : providerResult.validatedArticleCount === 0
            ? 'no-valid-articles'
            : providerResult.freshEligibleArticleCount === 0
              ? 'no-current-articles'
            : providerResult.relevantArticleCount === 0
              ? 'no-relevant-articles'
              : 'articles-ingested';
      return {
        id: resolvedProviders[index].id,
        sourceName: resolvedProviders[index].sourceName,
        providerReachable: fetchStatus === 'success',
        fetchStatus,
        lastAttemptAt: fetchedAt,
        lastSuccessfulFetchAt: fetchStatus === 'success'
          ? fetchedAt
          : previousStatus?.lastSuccessfulFetchAt || null,
        articlesReturned: providerResult?.rawArticleCount || 0,
        normalizedArticles: providerResult?.normalizedArticleCount || 0,
        validatedArticles: providerResult?.validatedArticleCount || 0,
        freshEligibleArticles: providerResult?.freshEligibleArticleCount || 0,
        relevantArticles: providerResult?.relevantArticleCount || 0,
        validButIrrelevantArticles: providerResult?.validButIrrelevantArticleCount || 0,
        rejectionReasons: providerResult?.rejectionReasons || {},
        exclusionReasons: providerResult?.exclusionReasons || {},
        status: ingestionStatus,
        ...(result.status === 'rejected' ? { error: safeProviderError(result.reason) } : {}),
      };
    });
    const articles = selectDiverseArticles(
      deduplicateArticles(providerResults.flatMap((result) => result?.articles || [])),
    );

    if (successful.length === 0 && previousCache?.articles?.length) {
      newsCache = {
        ...previousCache,
        stale: true,
        lastAttemptAt: fetchedAt,
        providerCount: resolvedProviders.length,
        fetchSuccessfulProviders: 0,
        fetchFailedProviders: failed.length,
        providerStatuses,
      };
      newsCacheExpiresAt = Date.now() + Math.min(refreshMs, 5 * 60 * 1000);
      return newsCache;
    }

    newsCache = {
      included: articles.length > 0,
      articles,
      fetchedAt,
      lastAttemptAt: fetchedAt,
      stale: false,
      providerCount: resolvedProviders.length,
      fetchSuccessfulProviders: successful.length,
      fetchFailedProviders: failed.length,
      providerStatuses,
    };
    newsCacheExpiresAt = Date.now() + refreshMs;
    return newsCache;
  })();

  try {
    return await newsRefreshPromise;
  } finally {
    newsRefreshPromise = null;
  }
}

function clearMarketNewsCache() {
  newsCache = null;
  newsCacheExpiresAt = 0;
  newsRefreshPromise = null;
}

module.exports = {
  SOURCE_PROVIDERS,
  parseFeedXmlDetailed,
  parseFeedXml,
  canonicalizeArticleUrl,
  hasQualifyingMacroEvidence,
  classifyArticle,
  scoreArticleRelevance,
  scoreArticleQuality,
  isMacroMarketArticle,
  deduplicateArticles,
  selectDiverseArticles,
  sanitizeUntrustedText,
  getMarketNews,
  clearMarketNewsCache,
};
