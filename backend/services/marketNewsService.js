const axios = require('axios');

const DEFAULT_REFRESH_MS = 45 * 60 * 1000;
const DEFAULT_REQUEST_TIMEOUT_MS = 5000;
const MAX_ARTICLES = 30;
const MAX_TITLE_LENGTH = 240;
const MAX_SUMMARY_LENGTH = 1000;

const SOURCE_PROVIDERS = [
  {
    id: 'rbi',
    sourceName: 'Reserve Bank of India',
    sourceUrl: 'https://www.rbi.org.in/',
    feedUrl: 'https://rbi.org.in/pressreleases_rss.xml',
  },
  {
    id: 'economic-times',
    sourceName: 'The Economic Times',
    sourceUrl: 'https://economictimes.indiatimes.com/markets/stocks',
    feedUrl: 'https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms',
  },
  {
    id: 'moneycontrol',
    sourceName: 'Moneycontrol',
    sourceUrl: 'https://www.moneycontrol.com/',
    feedUrl: 'https://www.moneycontrol.com/rss/marketreports.xml',
  },
];

const TOPIC_PATTERNS = [
  ['RBI monetary policy', /\b(RBI|monetary policy|repo rate|reverse repo)\b/i],
  ['Inflation', /\b(inflation|CPI|consumer price)\b/i],
  ['Interest rates', /\b(interest rates?|bond yields?|yields?|debt)\b/i],
  ['GDP and economic growth', /\b(GDP|economic growth|growth rate)\b/i],
  ['FII/FPI flows', /\b(FII|FPI|foreign institutional|foreign portfolio)\b/i],
  ['DII flows', /\b(DII|domestic institutional)\b/i],
  ['Mutual fund flows', /\b(mutual fund|mutual funds|AMC|AUM)\b/i],
  ['SIP trends', /\b(SIP|systematic investment)\b/i],
  ['Equity markets', /\b(equity|stocks?|Nifty|Sensex|indices|market)\b/i],
  ['Debt markets', /\b(debt market|bonds?|gilts?|government securities)\b/i],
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

function decodeXml(value = '') {
  return String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(item, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = item.match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)</${escaped}>`, 'i'));
  return match ? decodeXml(match[1]) : '';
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

function isValidSourceUrl(value, allowedHosts) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    return allowedHosts ? allowedHosts.has(url.hostname.replace(/^www\./, '')) : true;
  } catch {
    return false;
  }
}

function parsePublishedAt(value) {
  if (!value) return null;
  const date = new Date(value);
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

  const impactHorizon = /\b(daily|today|tomorrow|intraday|weekly|quarter|year|long-term)\b/i.test(text)
    ? (/quarter|year|long-term/i.test(text) ? 'medium-to-long' : 'short')
    : 'medium';

  const containsVerifiedNumber = /\b\d+(?:,\d+)*(?:\.\d+)?\s*(?:%|crore|lakh|basis points?|bps|bn|million|billion)\b/i.test(text);
  return {
    category: relevantTopics.some((topic) => topic.includes('Debt') || topic === 'Interest rates') ? 'debt' : 'market',
    relevantSectors,
    relevantTopics,
    sentiment,
    impactHorizon,
    containsVerifiedNumber,
  };
}

function parseFeedXml(xml, provider, fetchedAt, now) {
  const items = String(xml).match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) || [];
  const allowedHosts = new Set([provider.sourceUrl ? new URL(provider.sourceUrl).hostname.replace(/^www\./, '') : '']);
  return items.map((item) => {
    const title = sanitizeUntrustedText(extractTag(item, 'title'), MAX_TITLE_LENGTH);
    const summary = sanitizeUntrustedText(
      extractTag(item, 'description') || extractTag(item, 'content:encoded') || extractTag(item, 'summary'),
      MAX_SUMMARY_LENGTH,
    );
    const rawUrl = extractTag(item, 'link') || extractTag(item, 'guid') || extractAttribute(item, 'guid', 'href');
    let sourceUrl = rawUrl;
    try {
      sourceUrl = new URL(rawUrl).toString();
    } catch {
      sourceUrl = '';
    }
    if (!title || !sourceUrl || !isValidSourceUrl(sourceUrl, allowedHosts)) return null;
    const publishedAt = parsePublishedAt(extractTag(item, 'pubDate') || extractTag(item, 'published'));
    if (!publishedAt) return null;
    const ageMs = now.getTime() - new Date(publishedAt).getTime();
    if (ageMs < -48 * 60 * 60 * 1000 || ageMs > 7 * 24 * 60 * 60 * 1000) return null;
    const hash = `${provider.id}:${sourceUrl}`;
    const id = require('crypto').createHash('sha256').update(hash).digest('hex').slice(0, 18);
    const classified = classifyArticle(title, summary);
    const ageHours = Math.max(0, ageMs / (60 * 60 * 1000));
    const freshnessScore = ageHours <= 24 ? 35 : ageHours <= 72 ? 20 : 10;
    const sourceScore = provider.id === 'rbi' ? 30 : 22;
    const topicScore = classified.relevantTopics.length ? 15 : 5;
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
      relevanceScore: Math.min(100, freshnessScore + sourceScore + topicScore),
      verificationStatus: provider.id === 'rbi' ? 'official-source' : 'publisher-rss',
    };
  }).filter(Boolean);
}

async function fetchProvider(provider, fetchedAt, now) {
  const timeout = Number(process.env.MARKET_NEWS_REQUEST_TIMEOUT_MS) || DEFAULT_REQUEST_TIMEOUT_MS;
  const response = await axios.get(provider.feedUrl, {
    timeout,
    maxContentLength: 2 * 1024 * 1024,
    maxRedirects: 2,
    headers: { 'User-Agent': 'MF-Tracker/1.0 market-news-reader' },
  });
  return parseFeedXml(response.data, provider, fetchedAt, now);
}

function deduplicateArticles(articles) {
  const byKey = new Map();
  const byTitle = new Map();
  for (const article of articles) {
    const urlKey = article.sourceUrl.replace(/[?#].*/, '').replace(/\/$/, '');
    const titleKey = article.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const existingByUrl = byKey.get(urlKey);
    const existingByTitle = titleKey ? byTitle.get(titleKey) : null;
    const existing = existingByUrl || existingByTitle;
    if (!existing || new Date(article.publishedAt) > new Date(existing.publishedAt)) {
      if (existing) {
        const existingUrlKey = existing.sourceUrl.replace(/[?#].*/, '').replace(/\/$/, '');
        const existingTitleKey = existing.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        byKey.delete(existingUrlKey);
        if (existingTitleKey) byTitle.delete(existingTitleKey);
      }
      byKey.set(urlKey, article);
      if (titleKey) byTitle.set(titleKey, article);
    }
  }
  return Array.from(byKey.values()).sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
}

async function getMarketNews({ refresh = false, now = new Date(), providers = SOURCE_PROVIDERS } = {}) {
  const refreshMs = Number(process.env.MARKET_NEWS_REFRESH_MS) || DEFAULT_REFRESH_MS;
  if (!refresh && newsCache && Date.now() < newsCacheExpiresAt) return newsCache;
  const fetchedAt = now.toISOString();
  const results = await Promise.allSettled(providers.map((provider) => fetchProvider(provider, fetchedAt, now)));
  const articles = deduplicateArticles(results
    .filter((result) => result.status === 'fulfilled')
    .flatMap((result) => result.value));
  newsCache = {
    included: articles.length > 0,
    articles: articles.slice(0, MAX_ARTICLES),
    fetchedAt,
    providerCount: providers.length,
    successfulProviders: results.filter((result) => result.status === 'fulfilled').length,
    failedProviders: results.filter((result) => result.status === 'rejected').length,
  };
  newsCacheExpiresAt = Date.now() + refreshMs;
  return newsCache;
}

function clearMarketNewsCache() {
  newsCache = null;
  newsCacheExpiresAt = 0;
}

module.exports = {
  SOURCE_PROVIDERS,
  parseFeedXml,
  classifyArticle,
  deduplicateArticles,
  sanitizeUntrustedText,
  getMarketNews,
  clearMarketNewsCache,
};
