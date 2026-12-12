const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildEnrichedPortfolioContext,
  clearMarketContextCache,
  derivePortfolioFacts,
  deriveNewsRelevance,
  fetchMarketContext,
  marketObservationFreshness,
  navObservationFreshness,
  normalizeYahooChartResult,
} = require('../services/portfolioContextService');

function portfolioFixture(latestDate = '11-12-2026') {
  return {
    portfolio: {
      currentValue: 1000,
      investedAmount: 900,
      totalProfitLoss: 100,
      oneDayChange: 5,
      latestDate,
      fetchedAt: '2026-12-12T11:55:00.000Z',
    },
    schemes: [
      {
        scheme_code: 1001,
        scheme_name: 'Example Large Cap Fund',
        principal: 700,
        marketValue: 750,
        profit: 50,
      },
      {
        scheme_code: 1002,
        scheme_name: 'Example Debt Fund',
        principal: 200,
        marketValue: 250,
        profit: 50,
      },
    ],
  };
}

test('portfolio NAV percentages are retained only when supplied from comparable observations', () => {
  const portfolioDetails = portfolioFixture();
  portfolioDetails.portfolio.oneDayChangePct = 0.5;
  portfolioDetails.schemes[0].oneDayChange = 5;
  portfolioDetails.schemes[0].oneDayChangePct = 2;

  const comparableFacts = derivePortfolioFacts(portfolioDetails);
  assert.equal(comparableFacts.totals.oneDayChangePct, 0.5);
  assert.equal(comparableFacts.largestHoldings[0].oneDayChangePct, 2);

  delete portfolioDetails.portfolio.oneDayChangePct;
  delete portfolioDetails.schemes[0].oneDayChangePct;
  const unavailableFacts = derivePortfolioFacts(portfolioDetails);
  assert.equal(unavailableFacts.totals.oneDayChangePct, null);
  assert.equal(unavailableFacts.largestHoldings[0].oneDayChangePct, null);
});

test('name-inferred fund categories do not establish portfolio exposure to news', () => {
  const facts = {
    categoryExposure: [
      { category: 'Large Cap', allocationPct: 75 },
      { category: 'Debt', allocationPct: 25 },
    ],
    categoryClassification: { source: 'inferred-from-scheme-name', verified: false },
  };
  const broadNews = deriveNewsRelevance({
    relevantTopics: ['Equity markets', 'Interest rates'],
    relevantSectors: [],
    rankingScore: 70,
  }, facts);
  const companyNews = deriveNewsRelevance({
    relevantTopics: ['Corporate earnings'],
    relevantSectors: ['Banking'],
    rankingScore: 70,
  }, facts);

  assert.equal(broadNews.relevanceLevel, 'general');
  assert.deepEqual(broadNews.relevantFundCategories, []);
  assert.match(broadNews.relevanceReason, /categories are inferred/i);
  assert.equal(broadNews.portfolioImpactConfidence, 'low');
  assert.equal(companyNews.relevanceLevel, 'general');
  assert.deepEqual(companyNews.relevantFundCategories, []);
});

test('Yahoo chart normalization keeps quote timestamps aligned when the latest close is missing', () => {
  const result = normalizeYahooChartResult(
    { label: 'Nifty 50', symbol: '^NSEI' },
    {
      meta: { dataGranularity: '1d', exchangeTimezoneName: 'Asia/Kolkata' },
      timestamp: [1000, 2000, 3000],
      indicators: { quote: [{ close: [100, 110, null] }] },
    },
    new Date('1970-01-02T00:00:00.000Z'),
  );

  assert.equal(result.latest, 110);
  assert.equal(result.change, 10);
  assert.equal(result.asOf, new Date(2000 * 1000).toISOString());
  assert.equal(result.isLive, false);
  assert.equal(result.dataMode, 'latest-available-daily');
});

test('Yahoo chart normalization rejects non-daily, future, and non-session observations', () => {
  const symbol = { label: 'Nifty 50', symbol: '^NSEI' };
  const now = new Date('2026-12-12T18:00:00.000Z');
  const baseResult = {
    meta: { dataGranularity: '1d', exchangeTimezoneName: 'Asia/Kolkata' },
    timestamp: [
      Date.parse('2026-12-11T00:00:00.000Z') / 1000,
      Date.parse('2026-12-12T00:00:00.000Z') / 1000,
    ],
    indicators: { quote: [{ close: [100, 101] }] },
  };

  assert.equal(normalizeYahooChartResult(symbol, {
    ...baseResult,
    meta: { ...baseResult.meta, dataGranularity: '1wk' },
  }, now), null);
  assert.equal(normalizeYahooChartResult(symbol, baseResult, now), null);
  assert.equal(normalizeYahooChartResult(symbol, {
    ...baseResult,
    meta: { dataGranularity: '1d' },
  }, now), null);
});

test('Yahoo market observations on configured exchange holidays are rejected', () => {
  const result = normalizeYahooChartResult(
    { label: 'Nifty 50', symbol: '^NSEI' },
    {
      meta: { dataGranularity: '1d', exchangeTimezoneName: 'Asia/Kolkata' },
      timestamp: [
        Date.parse('2026-12-11T03:30:00.000Z') / 1000,
        Date.parse('2026-12-14T03:30:00.000Z') / 1000,
      ],
      indicators: { quote: [{ close: [20_000, 20_100] }] },
    },
    new Date('2026-12-15T12:00:00.000Z'),
    ['2026-12-14'],
  );

  assert.equal(result, null);
});

test('market freshness follows expected sessions across weekends and configured holidays', () => {
  const fridayClose = { sessionDate: '2026-12-11', exchangeTimezone: 'Asia/Kolkata' };
  const weekend = marketObservationFreshness(
    fridayClose,
    new Date('2026-12-13T12:00:00.000Z'),
  );
  const sameDayAfterClose = marketObservationFreshness(
    { sessionDate: '2026-12-14', exchangeTimezone: 'Asia/Kolkata' },
    new Date('2026-12-14T12:00:00.000Z'),
  );
  const marketHoliday = marketObservationFreshness(
    fridayClose,
    new Date('2026-12-15T17:00:00.000Z'),
    { holidays: ['2026-12-14'] },
  );
  const missingSession = marketObservationFreshness(
    fridayClose,
    new Date('2026-12-15T17:00:00.000Z'),
  );

  assert.equal(weekend.status, 'fresh');
  assert.equal(weekend.observationStatus, 'previous-session');
  assert.equal(weekend.expectedSessionDate, '2026-12-11');
  assert.equal(sameDayAfterClose.observationStatus, 'delayed');
  assert.equal(marketHoliday.status, 'fresh');
  assert.equal(marketHoliday.observationStatus, 'previous-session');
  assert.equal(marketHoliday.expectedSessionDate, '2026-12-15');
  assert.equal(missingSession.status, 'stale');
  assert.equal(missingSession.missedSessions, 2);
});

test('NAV freshness uses business-day valuation lag, independently of fetch time', () => {
  const weekend = navObservationFreshness(
    '11-12-2026',
    new Date('2026-12-13T12:00:00.000Z'),
  );
  const holiday = navObservationFreshness(
    '11-12-2026',
    new Date('2026-12-15T17:00:00.000Z'),
    { holidays: ['2026-12-14'], maxLagBusinessDays: 1 },
  );
  const oldNav = navObservationFreshness(
    '01-12-2026',
    new Date('2026-12-15T17:00:00.000Z'),
  );

  assert.equal(weekend.status, 'fresh');
  assert.equal(weekend.observationStatus, 'current');
  assert.equal(holiday.status, 'fresh');
  assert.equal(holiday.observationStatus, 'delayed');
  assert.equal(holiday.missedBusinessDays, 1);
  assert.equal(oldNav.status, 'stale');
});

test('market context retains last-known-good indices after a complete provider outage', async () => {
  clearMarketContextCache();
  const symbols = [{ label: 'Nifty 50', symbol: '^NSEI' }];
  const now = new Date('2026-12-12T12:00:00.000Z');
  const previousIndex = {
    label: 'Nifty 50',
    symbol: '^NSEI',
    latest: 20000,
    change: 100,
    changePct: 0.5,
    asOf: '2026-12-11T10:00:00.000Z',
    source: 'Yahoo Finance chart API',
  };
  try {
    await fetchMarketContext({
      refresh: true,
      now,
      symbols,
      symbolFetcher: async () => previousIndex,
    });
    const stale = await fetchMarketContext({
      refresh: true,
      now: new Date('2026-12-13T12:00:00.000Z'),
      symbols,
      symbolFetcher: async () => { throw new Error('provider details'); },
    });

    assert.equal(stale.stale, true);
    assert.equal(stale.indices[0].latest, 20000);
    assert.equal(stale.marketDataAsOf, previousIndex.asOf);
    assert.equal(stale.providerStatuses[0].status, 'unavailable');
  } finally {
    clearMarketContextCache();
  }
});

test('enriched context separates portfolio, market, and news freshness and discloses missing holdings data', async () => {
  const now = new Date('2026-12-12T12:00:00.000Z');
  const context = await buildEnrichedPortfolioContext(portfolioFixture('01-12-2026'), {
    now,
    marketContextFetcher: async () => ({
      included: true,
      indices: [{
        label: 'Nifty 50',
        symbol: '^NSEI',
        latest: 20000,
        change: 100,
        changePct: 0.5,
        asOf: '2026-12-01T10:00:00.000Z',
        source: 'Yahoo Finance chart API',
      }],
      sources: ['Yahoo Finance chart API'],
      fetchedAt: '2026-12-12T11:55:00.000Z',
      marketDataAsOf: '2026-12-01T10:00:00.000Z',
      stale: false,
    }),
    newsFetcher: async () => ({
      included: true,
      articles: [{
        id: 'broad-market',
        title: 'Broad market update',
        sourceName: 'The Economic Times',
        sourceUrl: 'https://economictimes.indiatimes.com/markets/stocks/news/test',
        publishedAt: '2026-12-12T10:00:00.000Z',
        fetchedAt: '2026-12-12T11:55:00.000Z',
        relevantTopics: ['Equity markets'],
        relevantSectors: [],
        rankingScore: 80,
      }],
      fetchedAt: '2026-12-12T11:55:00.000Z',
      fetchSuccessfulProviders: 1,
      fetchFailedProviders: 0,
      stale: false,
    }),
  });

  assert.equal(context.freshness.portfolio.status, 'stale');
  assert.equal(context.freshness.portfolio.fetchedAt, '2026-12-12T11:55:00.000Z');
  assert.equal(context.freshness.portfolio.observationStatus, 'stale');
  assert.equal(context.freshness.market.status, 'stale');
  assert.equal(context.freshness.news.status, 'fresh');
  assert.equal(context.dataAvailability.verifiedFundHoldings, false);
  assert.equal(context.marketNews.articles[0].relevanceLevel, 'general');
  assert.deepEqual(context.marketNews.articles[0].relevantFundCategories, []);
  assert.equal(context.dataAvailability.comparableBenchmarkReturns, false);
  assert.equal(context.dataAvailability.historicalVolatility, false);
  assert.match(context.contextNotes.join(' '), /verified fund holdings/i);
});
