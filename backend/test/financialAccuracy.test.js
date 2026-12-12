const test = require('node:test');
const assert = require('node:assert/strict');

const {
  classifyArticle,
  clearMarketNewsCache,
  getMarketNews,
  parseFeedXml,
} = require('../services/marketNewsService');
const {
  deriveNewsRelevance,
  derivePortfolioFacts,
  normalizeYahooChartResult,
} = require('../services/portfolioContextService');
const portfolioInsightRoute = require('../routes/portfolioInsight');

const benchmarkUnavailable = 'Benchmark comparison is currently unavailable.';
const now = new Date('2026-12-12T18:00:00.000Z');
const schemeCode = 147946;
const portfolio = {
  portfolio: {
    currentValue: 1_000,
    investedAmount: 900,
    totalProfitLoss: 100,
    oneDayChange: -50,
    latestDate: '11-12-2026',
  },
  schemes: [{
    scheme_code: schemeCode,
    scheme_name: 'Example Large Cap Fund',
    principal: 900,
    marketValue: 1_000,
    profit: 100,
  }],
};

function baseContext(overrides = {}) {
  return {
    facts: derivePortfolioFacts(portfolio),
    dataAvailability: {
      verifiedFundHoldings: false,
      verifiedCompanyExposure: false,
      verifiedSectorExposure: false,
      verifiedFundCategories: false,
      historicalVolatility: false,
      drawdown: false,
      comparableBenchmarkReturns: false,
    },
    marketContext: { included: false, indices: [], fetchedAt: now.toISOString(), marketDataAsOf: null },
    marketNews: { fetchedAt: now.toISOString(), articles: [] },
    freshness: { portfolio: { status: 'fresh' }, market: { status: 'unavailable' }, news: { status: 'unavailable' } },
    ...overrides,
  };
}

function insightCard(type, message, extra = {}) {
  return {
    type,
    title: 'Portfolio observation',
    severity: 'neutral',
    message,
    ...extra,
  };
}

function rbiMacroArticle(overrides = {}) {
  return {
    id: 'rbi-policy',
    title: 'RBI changes repo rate in latest monetary policy decision',
    sourceName: 'Reserve Bank of India',
    sourceUrl: 'https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=64030',
    publishedAt: now.toISOString(),
    eventType: 'policy-or-economic-data',
    eventLabel: 'Policy or economic data',
    relevantTopics: ['RBI monetary policy', 'Interest rates'],
    sourceConfidence: 'high',
    sourceConfidenceReason: 'Official regulator feed attribution and host were validated; contents are not independently fact-checked.',
    sourceReliability: 'official',
    verificationStatus: 'official-source',
    articleFreshness: 'fresh',
    ...overrides,
  };
}

test('outperformance is removed without comparable matched-period benchmark returns', () => {
  const context = baseContext();
  const normalized = portfolioInsightRoute.normalizeInsightPayload({
    summary: 'The portfolio outperformed Nifty 50 this month.',
    cards: [insightCard('performance', 'Current value is ₹1,000 against ₹900 recorded principal.')],
  }, new Set([schemeCode]), context);

  assert.match(normalized.summary, /Portfolio value is/);
  assert.doesNotMatch(normalized.summary, /outperformed/i);
  assert.equal(normalized.benchmarkComparison.available, false);
  assert.equal(normalized.benchmarkComparison.message, benchmarkUnavailable);
  assert.doesNotMatch(JSON.stringify(normalized), /outperformed/i);
});

test('a single daily decline cannot produce a historical volatility or risk card', () => {
  const filtered = portfolioInsightRoute.filterUnsupportedFinancialCards({
    cards: [
      insightCard('risk', 'The one-day decline indicates elevated historical volatility.'),
      insightCard('performance', 'The daily portfolio loss is a warning.', { severity: 'caution' }),
    ],
  }, baseContext());

  assert.deepEqual(filtered.cards, []);
});

test('name-inferred fund category cannot establish company-level exposure', () => {
  const facts = derivePortfolioFacts(portfolio);
  const relevance = deriveNewsRelevance({
    relevantTopics: ['Equity markets'],
    relevantSectors: ['Information technology'],
    rankingScore: 60,
    rankingFactors: { sourceCredibility: 18 },
  }, facts);

  assert.equal(facts.categoryClassification.verified, false);
  assert.equal(relevance.relevanceLevel, 'general');
  assert.deepEqual(relevance.relevantFundCategories, []);
  assert.equal(relevance.portfolioImpactConfidence, 'low');
});

test('missing verified holdings keeps stock stories in Market News, not portfolio insight cards', () => {
  const article = {
    id: 'company-story',
    title: 'Technology company reports quarterly results',
    sourceName: 'The Economic Times',
    sourceUrl: 'https://economictimes.indiatimes.com/markets/stocks/news/company-story',
    publishedAt: now.toISOString(),
    eventType: 'reported-results',
    eventLabel: 'Reported results',
    sourceConfidence: 'high',
    sourceConfidenceReason: 'Publisher attribution validated; not independently fact-checked.',
    articleFreshness: 'fresh',
    relevanceLevel: 'general',
    sources: [],
  };
  const context = baseContext({ marketNews: { fetchedAt: now.toISOString(), articles: [article] } });
  const normalized = portfolioInsightRoute.normalizeInsightPayload({
    summary: 'General market context is available.',
    cards: [insightCard('marketNews', 'Company results may affect this fund.', {
      sourceIds: [article.id],
      relatedSchemes: [schemeCode],
    })],
  }, new Set([schemeCode]), context);
  assert.deepEqual(normalized.cards, []);
  assert.equal(normalized.marketNews[0].id, article.id);
  assert.equal(normalized.marketNews[0].relevanceLevel, 'general');
  assert.equal(normalized.marketNews[0].portfolioImpactConfidence, 'low');
});

test('generic news review actions and unsupported action cards are filtered out', () => {
  const filtered = portfolioInsightRoute.filterUnsupportedFinancialCards({
    summary: 'A portfolio snapshot.',
    cards: [
      insightCard('marketNews', 'Review the linked publisher report.', { recommendedReview: 'Review the source.' }),
      insightCard('action', 'Review the linked publisher report.', { recommendedReview: 'Review the source.' }),
      insightCard('watchpoint', 'A general headline may matter.', { recommendedReview: 'Review the news.' }),
      insightCard('performance', 'Calculated portfolio snapshot.'),
    ],
  }, baseContext());

  assert.deepEqual(filtered.cards.map((card) => card.type), ['performance']);
  assert.doesNotMatch(JSON.stringify(filtered.cards), /publisher report|Review the source|Review the news/i);
});

test('duplicate normalized review actions are discarded without crashing normalization', () => {
  const normalized = portfolioInsightRoute.normalizeInsightPayload({
    summary: 'A calculated portfolio snapshot.',
    cards: [
      insightCard('performance', 'First calculation.'),
      insightCard('performance', 'Second calculation.'),
    ],
  }, new Set([schemeCode]), baseContext());

  assert.equal(normalized.cards.length, 1);
  assert.equal(normalized.cards[0].type, 'performance');
});

test('weak macro evidence categories do not generate cards', () => {
  const weakArticles = [
    rbiMacroArticle({
      id: 'investor-preference',
      title: 'Prominent investor prefers gold and advises holding it',
      relevantTopics: ['Investor views'],
      eventType: 'opinion',
    }),
    rbiMacroArticle({
      id: 'gold-commentary',
      title: 'Gold price commentary suggests the commodity remains attractive',
      relevantTopics: ['Commodities'],
      eventType: 'asset-price',
    }),
    rbiMacroArticle({
      id: 'stock-ranking',
      title: 'Top 10 stock rankings for the month',
      relevantTopics: ['Equity markets'],
      eventType: 'ranking',
    }),
    rbiMacroArticle({
      id: 'return-ranking',
      title: 'Best mutual fund returns in a yearly ranking',
      relevantTopics: ['Mutual fund flows'],
      eventType: 'historical-performance',
    }),
  ];
  const context = baseContext({
    marketNews: { articles: weakArticles },
  });

  assert.deepEqual(portfolioInsightRoute.buildMacroObservationCards(context, 3), []);
});

test('dividend and GAIL dividend stories do not generate macro cards', () => {
  const context = baseContext({
    marketNews: {
      articles: [
        rbiMacroArticle({
          id: 'dividend-growth',
          title: 'Dividend growth stocks rank ahead of peers',
          relevantTopics: ['Mutual fund flows'],
          eventType: 'general-news',
        }),
        rbiMacroArticle({
          id: 'gail-dividend',
          title: 'GAIL announces dividend for shareholders',
          relevantTopics: ['Mutual fund flows'],
          eventType: 'reported-results',
        }),
      ],
    },
  });

  assert.deepEqual(portfolioInsightRoute.buildMacroObservationCards(context, 3), []);
});

test('post-generation macro validation rejects weak evidence', () => {
  const article = rbiMacroArticle({
    id: 'dividend-growth',
    title: 'Dividend growth stocks rank ahead of peers',
    relevantTopics: ['Mutual fund flows'],
    eventType: 'policy-or-economic-data',
    macroSignificance: true,
  });
  const context = baseContext({
    marketNews: { articles: [article] },
  });
  const filtered = portfolioInsightRoute.filterUnsupportedFinancialCards({
    summary: 'A portfolio snapshot.',
    cards: [insightCard('macro', 'A rate development may influence broad debt-market conditions.', {
      sourceIds: [article.id],
    })],
  }, context);

  assert.deepEqual(filtered.cards, []);
});

test('strong policy and macro evidence categories may generate cards', () => {
  const strongArticles = [
    rbiMacroArticle({ id: 'rbi-policy' }),
    rbiMacroArticle({
      id: 'sebi-regulation',
      title: 'SEBI issues new mutual fund disclosure regulation',
      sourceName: 'Moneycontrol',
      sourceUrl: 'https://www.moneycontrol.com/news/business/sebi-mutual-fund-disclosure-regulation.html',
      sourceReliability: 'publisher',
      relevantTopics: ['SEBI and fund regulation'],
    }),
    rbiMacroArticle({
      id: 'inflation-release',
      title: 'India inflation data released for December',
      sourceName: 'Economic Times',
      sourceUrl: 'https://economictimes.indiatimes.com/news/economy/indicators/india-inflation-data/articleshow/123.html',
      sourceReliability: 'publisher',
      relevantTopics: ['Inflation'],
    }),
    rbiMacroArticle({
      id: 'debt-market',
      title: 'Government bond yields react to liquidity conditions',
      sourceName: 'Moneycontrol',
      sourceUrl: 'https://www.moneycontrol.com/news/business/debt-market-liquidity-yields.html',
      sourceReliability: 'publisher',
      relevantTopics: ['Debt markets', 'Liquidity conditions'],
    }),
  ];
  const cards = portfolioInsightRoute.buildMacroObservationCards(baseContext({
    marketNews: { articles: strongArticles },
  }), 3);

  assert.ok(cards.length >= 3);
  assert.ok(cards.some((card) => card.theme === 'rates-liquidity-debt'));
  assert.ok(cards.some((card) => card.theme === 'regulation-policy'));
  assert.ok(cards.some((card) => card.theme === 'inflation'));
});

test('eligible macro evidence alone does not automatically add a macro card', () => {
  const context = baseContext({
    marketNews: { articles: [rbiMacroArticle()] },
  });
  const normalized = portfolioInsightRoute.normalizeInsightPayload({
    summary: 'A portfolio snapshot.',
    cards: [],
  }, new Set([schemeCode]), context);

  assert.equal(normalized.cards.some((card) => card.type === 'macro'), false);
});

test('evidence-based outcomes may return one or zero insight cards', () => {
  const context = baseContext();
  const oneCard = portfolioInsightRoute.normalizeInsightPayload({
    summary: 'A portfolio snapshot.',
    cards: [insightCard('performance', 'Current value is based on submitted portfolio figures.')],
  }, new Set([schemeCode]), context);
  const zeroCards = portfolioInsightRoute.normalizeInsightPayload({
    summary: 'A portfolio snapshot.',
    cards: [],
  }, new Set([schemeCode]), context);

  assert.equal(oneCard.cards.length, 1);
  assert.equal(oneCard.cards[0].type, 'performance');
  assert.equal(zeroCards.cards.length, 0);
});

test('high-confidence macro evidence produces a conditional insight with independent confidence and limitations', () => {
  const article = rbiMacroArticle();
  const context = baseContext({
    facts: {
      ...derivePortfolioFacts(portfolio),
      totals: { ...derivePortfolioFacts(portfolio).totals, currentValue: 1_000 },
    },
    marketNews: { articles: [article] },
  });
  const normalized = portfolioInsightRoute.normalizeInsightPayload({
    summary: 'A policy development may affect broad debt-market conditions.',
    cards: [insightCard('macro', 'A rate development may influence broad debt-market conditions.', {
      sourceIds: [article.id],
      relatedSchemes: [schemeCode],
    })],
  }, new Set([schemeCode]), context);
  const card = normalized.cards.find((item) => item.type === 'macro');

  assert.ok(card);
  assert.equal(card.sourceConfidence, 'high');
  assert.equal(card.portfolioImpactConfidence, 'low');
  assert.deepEqual(card.relatedSchemes, []);
  assert.match(card.recommendedReview, /debt-category allocation sensitivity/i);
  assert.match(card.evidenceSummary, /monetary-policy development concerns interest rates, liquidity or debt-market conditions/i);
  assert.match(card.sourceConfidenceReason, /have not been independently fact-checked/i);
  assert.ok(card.limitations.length >= 1);
  assert.match(card.limitations[0], /verified holdings and category-level exposures.*unavailable/i);
});

test('overlapping macro stories merge into one card with strongest evidence and retained limitations', () => {
  const context = baseContext({
    marketNews: {
      articles: [
        rbiMacroArticle({ id: 'rate-older', rankingScore: 100, publishedAt: '2026-12-11T10:00:00.000Z' }),
        rbiMacroArticle({ id: 'rate-strongest', rankingScore: 200 }),
        rbiMacroArticle({
          id: 'sebi-regulation',
          title: 'SEBI issues new mutual fund disclosure rules',
          sourceName: 'Moneycontrol',
          sourceUrl: 'https://www.moneycontrol.com/news/business/mutual-fund-disclosure-rules-article.html',
          sourceReliability: 'publisher',
          verificationStatus: 'publisher-feed',
          relevantTopics: ['SEBI and fund regulation'],
          eventType: 'policy-or-economic-data',
          rankingScore: 150,
        }),
        rbiMacroArticle({
          id: 'broad-equity',
          title: 'Nifty and Sensex declined as broad equity markets weakened',
          relevantTopics: ['Equity markets'],
          eventType: 'market-movement',
          rankingScore: 140,
        }),
      ],
    },
  });
  const cards = portfolioInsightRoute.buildMacroObservationCards(context, 3);
  const rateCard = cards.find((card) => card.theme === 'rates-liquidity-debt');

  assert.equal(cards.length, 2);
  assert.ok(rateCard);
  assert.deepEqual(rateCard.sourceIds, ['rate-strongest', 'rate-older']);
  assert.deepEqual(rateCard.evidence.map((item) => item.id), rateCard.sourceIds);
  assert.equal(rateCard.sourceConfidence, 'high');
  assert.equal(rateCard.portfolioImpactConfidence, 'low');
  assert.equal(rateCard.limitations.length, 1);
  assert.match(rateCard.recommendedReview, /debt-category allocation sensitivity/i);
});

test('macro review actions are specific and never use generic news-following language', () => {
  const context = baseContext({
    marketNews: { articles: [rbiMacroArticle()] },
  });
  const [card] = portfolioInsightRoute.buildMacroObservationCards(context, 3);

  assert.ok(card);
  assert.deepEqual(card.relatedSchemes, []);
  assert.match(card.recommendedReview, /debt-category allocation/i);
  assert.doesNotMatch(card.recommendedReview, /\b(monitor the news|follow this development|read the article|stay informed|watch this space)\b/i);
});

test('macro cards reject unsupported stock or fund ownership and investment advice', () => {
  const article = rbiMacroArticle();
  const context = baseContext({
    marketNews: { articles: [article] },
  });
  const rejectedClaims = [
    'Your fund holds company X and will benefit from this policy change.',
    'Buy the fund because returns are guaranteed.',
  ];

  for (const claim of rejectedClaims) {
    const filtered = portfolioInsightRoute.filterUnsupportedFinancialCards({
      cards: [insightCard('macro', claim, { sourceIds: [article.id] })],
    }, context);
    assert.deepEqual(filtered.cards, []);
  }
});

test('macro card without portfolio context or verified source citation is rejected', () => {
  const article = rbiMacroArticle();
  const citedCard = insightCard('macro', 'Rates may affect broad debt-market conditions.', {
    sourceIds: [article.id],
  });
  const noPortfolio = baseContext({
    facts: { totals: {} },
    marketNews: { articles: [article] },
  });
  const noCitation = baseContext({ marketNews: { articles: [article] } });

  assert.deepEqual(
    portfolioInsightRoute.filterUnsupportedFinancialCards({ cards: [citedCard] }, noPortfolio).cards,
    [],
  );
  assert.deepEqual(
    portfolioInsightRoute.filterUnsupportedFinancialCards({
      cards: [{ ...citedCard, sourceIds: [] }],
    }, noCitation).cards,
    [],
  );
});

test('analyst price targets stay in general Market News and never become portfolio returns', () => {
  const event = classifyArticle(
    'Broker raises price target, implying 35% upside for a technology stock',
    '',
  );
  assert.equal(classifyArticle('The company reported a realized stock return of 12%', '').eventType, 'realized-return');
  assert.equal(classifyArticle('Shares rose 12% over the past year', '').eventType, 'historical-performance');
  assert.equal(classifyArticle('Company guidance expects revenue growth', '').eventType, 'company-guidance');
  assert.equal(classifyArticle('Analysts forecast weaker growth next year', '').eventType, 'forecast');
  const article = {
    id: 'analyst-target',
    title: 'Broker raises price target, implying 35% upside for a technology stock',
    sourceName: 'The Economic Times',
    sourceUrl: 'https://economictimes.indiatimes.com/markets/stocks/news/target',
    publishedAt: now.toISOString(),
    ...event,
    sourceConfidence: 'high',
    articleFreshness: 'fresh',
    relevanceLevel: 'general',
    sources: [],
  };
  const normalized = portfolioInsightRoute.normalizeInsightPayload({
    summary: 'An analyst published a price target.',
    cards: [insightCard('marketNews', 'This target is an opportunity for the portfolio.', {
      sourceIds: [article.id],
      relatedSchemes: [schemeCode],
    })],
  }, new Set([schemeCode]), baseContext({ marketNews: { fetchedAt: now.toISOString(), articles: [article] } }));
  assert.deepEqual(normalized.cards, []);
  assert.equal(normalized.marketNews[0].eventType, 'analyst-price-target');
  assert.equal(event.eventType, 'analyst-price-target');
  assert.equal(normalized.marketNews[0].title, article.title);
  assert.equal(normalized.marketNews[0].relatedSchemes, undefined);
  assert.doesNotMatch(JSON.stringify(normalized.cards), /expected mutual-fund return|opportunity/i);
});

test('fund allocation concentration uses a documented threshold and never implies stock concentration', () => {
  const moderateContext = baseContext({
    facts: {
      ...derivePortfolioFacts(portfolio),
      concentration: {
        largestSchemeCode: schemeCode,
        largestSchemeName: 'Example Large Cap Fund',
        largestAllocationPct: 32.96,
        level: 'moderate',
        thresholds: { moderate: 30, high: 45 },
      },
    },
  });
  const moderateFallback = portfolioInsightRoute.buildPortfolioFallback(moderateContext);
  assert.equal(moderateFallback.cards.some((card) => card.type === 'concentration'), false);

  const highContext = baseContext({
    facts: {
      ...derivePortfolioFacts(portfolio),
      concentration: {
        largestSchemeCode: schemeCode,
        largestSchemeName: 'Example Large Cap Fund',
        largestAllocationPct: 50,
        level: 'high',
        thresholds: { moderate: 30, high: 45 },
      },
    },
  });
  const fallback = portfolioInsightRoute.buildPortfolioFallback(highContext);
  const normalized = portfolioInsightRoute.normalizeInsightPayload(
    fallback,
    new Set([schemeCode]),
    highContext,
  );
  const concentrationCard = normalized.cards.find((card) => card.type === 'concentration');

  assert.ok(concentrationCard);
  assert.match(concentrationCard.title, /mutual fund allocation/i);
  assert.match(concentrationCard.message, /45%/);
  assert.match(concentrationCard.message, /does not establish underlying stock/i);
  assert.deepEqual(concentrationCard.relatedSchemes, [schemeCode]);
});

test('source authenticity confidence remains independent from low portfolio-impact confidence', () => {
  const article = {
    id: 'authentic-source',
    title: 'Broad market update',
    sourceName: 'The Economic Times',
    sourceUrl: 'https://economictimes.indiatimes.com/markets/stocks/news/update',
    publishedAt: now.toISOString(),
    eventType: 'market-movement',
    eventLabel: 'Market movement',
    sourceConfidence: 'high',
    sourceConfidenceReason: 'Validated publisher attribution; not an independent fact-check.',
    portfolioImpactConfidence: 'low',
    portfolioImpactConfidenceReason: 'No verified company-level holdings.',
    articleFreshness: 'fresh',
    relevanceLevel: 'general',
    sources: [],
  };
  const normalized = portfolioInsightRoute.normalizeInsightPayload({
    summary: 'General market context.',
    cards: [insightCard('marketNews', 'Broad market news.', { sourceIds: [article.id] })],
  }, new Set([schemeCode]), baseContext({ marketNews: { articles: [article] } }));

  assert.equal(normalized.cards.length, 0);
  assert.equal(normalized.marketNews[0].sourceConfidence, 'high');
  assert.equal(normalized.marketNews[0].portfolioImpactConfidence, 'low');
  assert.equal(Object.hasOwn(normalized.marketNews[0], 'confidence'), false);
});

test('relevance ranking differs by evidence dimensions and numeric ranks are not user-facing', () => {
  const publisher = {
    id: 'economic-times',
    sourceName: 'The Economic Times',
    sourceUrl: 'https://economictimes.indiatimes.com/markets/stocks',
    reliability: 'publisher',
  };
  const xml = `<rss><channel>
    <item><title>RBI changes repo rate as inflation rises</title><link>https://economictimes.indiatimes.com/markets/stocks/news/rbi</link><pubDate>Fri, 11 Dec 2026 10:00:00 +0530</pubDate></item>
    <item><title>Technology firm launches a new mobile application</title><link>https://economictimes.indiatimes.com/markets/stocks/news/product</link><pubDate>Fri, 11 Dec 2026 10:00:00 +0530</pubDate></item>
  </channel></rss>`;
  const articles = parseFeedXml(xml, publisher, now.toISOString(), now);

  assert.equal(articles.length, 2);
  assert.notEqual(articles[0].rankingScore, articles[1].rankingScore);
  assert.notDeepEqual(articles[0].rankingFactors, articles[1].rankingFactors);
  const normalized = portfolioInsightRoute.normalizeInsightPayload({
    summary: 'A publisher reported a market update.',
    cards: [insightCard('marketNews', 'A market update was reported.', { sourceIds: [articles[0].id] })],
  }, new Set([schemeCode]), baseContext({
    marketNews: { fetchedAt: now.toISOString(), articles },
  }));
  assert.equal(Object.hasOwn(normalized.marketNews[0], 'rankingScore'), false);
  assert.equal(Object.hasOwn(normalized.marketNews[0], 'relevanceScore'), false);
});

test('recently fetched historical daily market data is not labeled live', () => {
  const historical = normalizeYahooChartResult(
    { label: 'Nifty 50', symbol: '^NSEI' },
    {
      meta: { dataGranularity: '1d', exchangeTimezoneName: 'Asia/Kolkata' },
      timestamp: [
        Date.parse('2026-12-10T00:00:00.000Z') / 1000,
        Date.parse('2026-12-11T00:00:00.000Z') / 1000,
      ],
      indicators: { quote: [{ close: [20_000, 20_100] }] },
    },
    now,
  );
  const normalized = portfolioInsightRoute.normalizeInsightPayload({
    summary: 'Portfolio snapshot.',
    cards: [insightCard('performance', 'Current value is based on submitted portfolio figures.')],
  }, new Set([schemeCode]), baseContext({
    marketContext: {
      included: true,
      indices: [historical],
      fetchedAt: now.toISOString(),
      marketDataAsOf: historical.asOf,
    },
  }));

  assert.equal(historical.isLive, false);
  assert.equal(historical.sessionDate, '2026-12-11');
  assert.equal(historical.dataMode, 'latest-available-daily');
  assert.equal(normalized.marketOverview.fetchedAt, now.toISOString());
  assert.equal(normalized.marketOverview.indices[0].isLive, false);
  assert.equal(normalized.marketOverview.dataMode, 'latest-available-daily');
});

test('daily index direction is not combined across different exchange sessions', () => {
  const context = baseContext({
    marketContext: {
      included: true,
      fetchedAt: now.toISOString(),
      marketDataAsOf: '2026-12-11T00:00:00.000Z',
      indices: [
        { label: 'Nifty 50', changePct: 0.8, asOf: '2026-12-11T00:00:00.000Z', sessionDate: '2026-12-11' },
        { label: 'Sensex', changePct: -0.5, asOf: '2026-12-10T00:00:00.000Z', sessionDate: '2026-12-10' },
      ],
    },
  });
  const normalized = portfolioInsightRoute.normalizeInsightPayload({
    summary: 'Portfolio snapshot.',
    cards: [insightCard('performance', 'Current value is based on submitted portfolio figures.')],
  }, new Set([schemeCode]), context);

  assert.equal(normalized.marketOverview.marketMood, 'not-comparable');
  assert.match(normalized.marketOverview.headline, /not from the same verified session/i);
  assert.equal(normalized.marketOverview.sameSessionDate, false);
});

test('successful provider fetch with zero articles is not reported as article ingestion', async () => {
  clearMarketNewsCache();
  try {
    const result = await getMarketNews({
      refresh: true,
      now,
      providers: [{
        id: 'empty-feed',
        sourceName: 'Empty Feed',
        sourceUrl: 'https://example.com',
      }],
      providerFetcher: async () => [],
    });

    assert.equal(result.included, false);
    assert.equal(result.providerStatuses[0].providerReachable, true);
    assert.equal(result.providerStatuses[0].fetchStatus, 'success');
    assert.equal(result.providerStatuses[0].articlesReturned, 0);
    assert.equal(result.providerStatuses[0].status, 'no-articles');
  } finally {
    clearMarketNewsCache();
  }
});
