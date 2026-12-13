# Market Intelligence Design

## Architecture

The market-news layer is independent of portfolio data and AI insight caching.

1. `marketNewsService.js` fetches permitted RSS feeds with bounded timeouts and an independent 45-minute cache.
2. Feed content is normalized, source/URL/date validated, freshness-filtered, classified by claim type, deduplicated before ranking, and ranked deterministically. Final selection balances relevance/quality with topic/theme diversity and publisher diversity; there is no per-publisher quota. Rejection reasons and valid-but-stale/irrelevant counts remain separate.
3. `portfolioContextService.js` combines latest available daily Nifty 50/Sensex observations, cached news, calculated portfolio facts, and expected business-day NAV freshness.
4. `llmService.js` builds bounded structured portfolio facts and a small set of trusted, high-confidence macro headlines. The remote AI execution adapter sends the complete prompt to the standalone AI Execution Platform. General/company headlines and article summaries are excluded.
5. `portfolioInsight.js` accepts supported portfolio calculations and cited macro observations only. Macro cards are theme-clustered, use conditional language, and retain low portfolio-impact confidence without verified category/holdings data.
6. React renders Market Pulse, portfolio observations, diversified Market News, and expandable technical diagnostics using the existing responsive card styles.

## Trust Boundaries

- News titles and summaries are untrusted text.
- Instruction-like text is removed before model prompting.
- The model cannot supply source URLs or IDs; the backend resolves them from cached RSS records.
- Only validated macro headlines can enter model context; all article text remains untrusted. General/company headlines cannot become portfolio insight cards or review actions.
- A card cannot cite a scheme code outside the submitted portfolio.
- Fund-name category inference is explicitly labelled unverified.
- News relevance is classified as direct, indirect, or general only from verified data. Current scheme categories are inferred, so portfolio news relevance remains general.
- Verified underlying fund holdings, sector/company exposure, disclosure dates, and fund overlap are not available in the current data model. No direct issuer-level news match is claimed.
- News cards never receive related scheme IDs without verified fund holdings. Portfolio calculations may reference scheme IDs only when they are computed from submitted scheme values.
- Source confidence and portfolio-impact confidence are independent. Publisher attribution does not establish that an article affects a particular portfolio.
- Analyst targets, implied upside, company guidance, forecasts, historical performance, and realized returns are distinct claim types.
- A one-day move is not historical volatility or drawdown. Those measures are unavailable without an adequate return series.
- Concentration means largest mutual-fund allocation / total current portfolio value. The documented thresholds are moderate at 30% and high at 45%; only a high single-fund allocation produces a caution. No stock, sector, or overlap concentration is inferred.
- Portfolio and benchmark performance cannot be compared: matched periods, valuation history, and comparable return methodologies are not available. The API reports “Benchmark comparison is currently unavailable.”
- Market News display ranking is deterministic and separate from AI insight eligibility. It prioritizes classified-topic relevance, then source credibility, freshness, event significance, and quality. Topic/theme and publisher diversity penalties balance the final set; neither is a hard quota. Selection reasons are shown without numeric scores.
- AI macro evidence uses a stricter gate: only approved policy, regulatory, liquidity, inflation, rates, debt, fund-flow, market-structure, or major economic-policy evidence can qualify. Weak commentary, rankings, dividends, opinions, and company-specific stories are rejected.

## Caching

- News cache refreshes every 45 minutes and market-index cache every 15 minutes by default; last-known-good data is retained with a stale flag when a complete refresh fails.
- `MARKET_NEWS_REFRESH_MS`, `MARKET_NEWS_REQUEST_TIMEOUT_MS`, `MARKET_NEWS_DUPLICATE_SIMILARITY_THRESHOLD`, `MARKET_CONTEXT_REFRESH_MS`, and `MARKET_CONTEXT_REQUEST_TIMEOUT_MS` tune bounded behavior.
- Market-index, news-fetch, portfolio-NAV, and insight-generation timestamps remain separate.
- Index observations require the provider's daily granularity and exchange timezone, reject future/weekend observations, include the provider timestamp and exchange-local session date, and carry an explicit not-live marker. Expected market sessions exclude weekends and `MARKET_HOLIDAYS`; fetch time is not treated as observation time. No automatic exchange-holiday calendar is configured.
- NAV freshness uses the oldest fund valuation in the portfolio and expected business-day lag, independently of the client-reported time when the portfolio data became available in the app. That timestamp is not the provider's observation time; the NAV valuation date is shown separately.
- The index pulse combines daily direction only when the observations share the same exchange-local session date; otherwise the values remain separately timestamped.
- News providers separately report reachability, fetch success, returned, normalized, validated, fresh-eligible, relevant, valid-but-irrelevant, rejection, and age-exclusion counts. Successful empty or all-stale responses are not marked as article ingestion.
- Publisher diversity has no hard per-source cap. The selector applies a publisher penalty to repeated sources and a topic penalty to repeated themes, then chooses the best adjusted score. Relevance and quality remain primary components, while diversity prevents a homogeneous set.
- NAV lag is configurable through `PORTFOLIO_DATA_STALE_AFTER_BUSINESS_DAYS`; `MARKET_HOLIDAYS` supports comma-separated ISO dates. News freshness continues to use `MARKET_NEWS_STALE_AFTER_HOURS`.
- AI insight cache keys include the market-news fetched timestamp.
- Refresh requests remain explicit from the frontend.
- Partial provider failures are reported in provider status metadata; complete refresh failures can fall back to the last successful cache.
